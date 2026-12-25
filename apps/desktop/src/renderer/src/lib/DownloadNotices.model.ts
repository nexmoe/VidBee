import {
  causeFromKey,
  failureCause,
  failureGroup,
  failureLine,
  pausedCauseKey,
} from "@vidbee/downloader-core/DownloadFailure.model";
import * as A from "effect/Array";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import type { FailureCause } from "@vidbee/downloader-core/DownloadFailure.model";

/**
 * What the notices read from one row of the download list.
 *
 * **Example** (A failed post of a profile)
 *
 * ```ts
 * import type { NoticeRecord } from "./DownloadNotices.model.js"
 * export const record: NoticeRecord = {
 *   url: "https://vsco.co/someone/media/1",
 *   status: "error",
 *   error: "ChallengeError: Cloudflare challenge",
 *   batchId: "vsco-1",
 *   createdAt: 1,
 * };
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface NoticeRecord {
  readonly batchId?: string | undefined;
  readonly completedAt?: number | undefined;
  readonly createdAt: number;
  readonly downloadedAt?: number | undefined;
  readonly error?: string | undefined;
  readonly internalStatus?: string | undefined;
  readonly parentId?: string | undefined;
  readonly playlistId?: string | undefined;
  readonly status: string;
  readonly statusReason?: string | null | undefined;
  readonly subStatus?: string | undefined;
  readonly url: string;
}

/**
 * Whether a download waits until someone resumes it. The queue's own status decides when it is known, because a
 * resumed row keeps its last `subStatus` until it starts.
 *
 * **Example** (A resumed row is not paused)
 *
 * ```ts
 * import { isPausedRecord } from "./DownloadNotices.model.js"
 * isPausedRecord({ status: "pending", subStatus: "paused", internalStatus: "queued" }) // => false
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const isPausedRecord = (record: {
  readonly internalStatus?: string | undefined;
  readonly status: string;
  readonly subStatus?: string | undefined;
}): boolean => record.status === "pending" && (record.internalStatus ?? record.subStatus) === "paused";

/**
 * The downloads of one group that failed or wait for one cause. `latest` is the time of the newest failure, and
 * `detail` and `url` belong to that failure.
 *
 * **Example** (Count the posts behind a cause)
 *
 * ```ts
 * import type { GroupCause } from "./DownloadNotices.model.js"
 * export const affected = (entry: GroupCause) => entry.failed + entry.paused
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GroupCause {
  readonly detail: string;
  readonly failed: number;
  readonly group: string;
  readonly key: string;
  readonly latest: number;
  readonly paused: number;
  readonly url: string;
}

/**
 * Every open cause in the download list. `shared` holds the groups under a header with several downloads, because only
 * those have notices, and `latestSingle` is the time of the newest failure outside of them.
 *
 * **Example** (Nothing failed)
 *
 * ```ts
 * import { indexFailures } from "./DownloadNotices.model.js"
 * indexFailures({ records: [] }).causes.length // => 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface FailureIndex {
  readonly causes: ReadonlyArray<GroupCause>;
  readonly latestSingle: number;
  readonly shared: MutableHashSet.MutableHashSet<string>;
}

/**
 * When the user dismissed a cause of a group: the time of its newest failure at that moment.
 *
 * **Example** (Accept one dismissal)
 *
 * ```ts
 * import { NoticeDismissals } from "./DownloadNotices.model.js"
 * import * as S from "effect/Schema"
 * S.is(NoticeDismissals)({ "batch:vsco-1 browser-check": 1_700_000_000_000 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const NoticeDismissals = S.Record(S.String, S.Finite);
/**
 * Decoded dismissals. See {@link NoticeDismissals} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type NoticeDismissals = typeof NoticeDismissals.Type;

/**
 * One notice under a group header. `cause` is null when the downloads failed for several reasons that have no
 * instructions of their own.
 *
 * **Example** (Find the paused notices)
 *
 * ```ts
 * import type { DownloadNotice } from "./DownloadNotices.model.js"
 * export const isPaused = (notice: DownloadNotice) => notice.paused > 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadNotice {
  readonly cause: FailureCause | null;
  readonly detail: string;
  readonly entries: ReadonlyArray<GroupCause>;
  readonly failed: number;
  readonly latest: number;
  readonly paused: number;
  readonly url: string;
}

/**
 * The notices of one header: `shown` stand under it, `waiting` were dismissed while their downloads still wait.
 * `uncovered` holds the failed downloads that no shown notice can retry.
 *
 * **Example** (Keep a Resume button)
 *
 * ```ts
 * import type { GroupNotices } from "./DownloadNotices.model.js"
 * export const needsResume = (notices: GroupNotices) => notices.waiting.length > 0
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface GroupNotices<T extends NoticeRecord = NoticeRecord> {
  readonly shown: ReadonlyArray<DownloadNotice>;
  readonly uncovered: ReadonlyArray<T>;
  readonly waiting: ReadonlyArray<DownloadNotice>;
}

interface RecordFacts {
  readonly failedAt: number | null;
  readonly group: string | null;
  readonly key: string | null;
}

// Rows are replaced, never changed, so the facts of a row stay true for as long as it exists.
const factsByRecord = new WeakMap<NoticeRecord, RecordFacts>();

const readFacts = (record: NoticeRecord): RecordFacts => {
  // A conversion stands under its download, and the queue never pauses it with the group.
  const group = record.parentId === undefined || record.parentId === "" ? failureGroup(record) : null;
  if (record.status === "error") {
    return {
      failedAt: record.completedAt ?? record.downloadedAt ?? record.createdAt,
      group,
      key: Option.getOrNull(Option.map(failureCause(record.error), (cause) => cause.key)),
    };
  }
  return { failedAt: null, group, key: isPausedRecord(record) ? pausedCauseKey(record.statusReason) : null };
};

const factsOf = (record: NoticeRecord): RecordFacts => {
  const known = factsByRecord.get(record);
  if (known !== undefined) return known;
  const facts = readFacts(record);
  factsByRecord.set(record, facts);
  return facts;
};

const entryId = (entry: { readonly group: string; readonly key: string }): string => `${entry.group} ${entry.key}`;

const withRecord = (entry: GroupCause, record: NoticeRecord, failedAt: number | null): GroupCause => {
  if (failedAt === null) return { ...entry, paused: entry.paused + 1 };
  const failed = entry.failed + 1;
  return entry.failed > 0 && failedAt <= entry.latest
    ? { ...entry, failed }
    : { ...entry, failed, latest: failedAt, detail: failureLine(record.error ?? ""), url: record.url };
};

const addOne = (counts: MutableHashMap.MutableHashMap<string, number>, key: string): void => {
  MutableHashMap.set(counts, key, Option.getOrElse(MutableHashMap.get(counts, key), () => 0) + 1);
};

/**
 * Collect every cause that groups of the download list share. A failure of one post, such as a deleted one, has none.
 * `savedHeader` names the header of a post that belongs to a saved profile. Such a header can hold many groups with one
 * download each.
 *
 * **Example** (Two posts behind one browser check)
 *
 * ```ts
 * import { indexFailures } from "./DownloadNotices.model.js"
 * const failed = { status: "error", error: "ChallengeError: Cloudflare challenge", batchId: "vsco-1", createdAt: 1 }
 * const index = indexFailures({
 *   records: [
 *     { ...failed, url: "https://vsco.co/someone/media/1" },
 *     { ...failed, url: "https://vsco.co/someone/media/2" },
 *   ],
 * })
 * index.causes[0]?.failed // => 2
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const indexFailures = <T extends NoticeRecord>(input: {
  readonly records: ReadonlyArray<T>;
  readonly savedHeader?: ((record: T) => string | null) | undefined;
}): FailureIndex => {
  const causes = MutableHashMap.empty<string, GroupCause>();
  const headers = MutableHashMap.empty<string, number>();
  const members: Array<{ readonly facts: RecordFacts; readonly header: string }> = [];
  for (const record of input.records) {
    const facts = factsOf(record);
    const { failedAt, group, key } = facts;
    const header = group === null ? "" : (input.savedHeader?.(record) ?? record.batchId ?? record.playlistId ?? "");
    if (header !== "") addOne(headers, header);
    if (failedAt !== null || key !== null) members.push({ facts, header });
    if (group === null || key === null) continue;
    const id = entryId({ group, key });
    const entry = Option.getOrElse(
      MutableHashMap.get(causes, id),
      (): GroupCause => ({ detail: "", failed: 0, group, key, latest: 0, paused: 0, url: record.url })
    );
    MutableHashMap.set(causes, id, withRecord(entry, record, failedAt));
  }
  const shared = MutableHashSet.empty<string>();
  let latestSingle = 0;
  for (const { facts, header } of members) {
    const size = Option.getOrElse(MutableHashMap.get(headers, header), () => 0);
    if (facts.group !== null && size > 1) MutableHashSet.add(shared, facts.group);
    else latestSingle = Math.max(latestSingle, facts.failedAt ?? 0);
  }
  return { causes: causes.pipe(MutableHashMap.values, A.fromIterable), latestSingle, shared };
};

const isDismissed = (entry: GroupCause, dismissed: NoticeDismissals): boolean => {
  const at = dismissed[entryId(entry)];
  return at !== undefined && at >= entry.latest;
};

const merge = (cause: FailureCause | null, entries: A.NonEmptyReadonlyArray<GroupCause>): DownloadNotice => {
  const newest = A.reduce(entries, entries[0], (found, entry) => (entry.latest > found.latest ? entry : found));
  return {
    cause,
    detail: newest.detail,
    entries,
    failed: A.reduce(entries, 0, (sum, entry) => sum + entry.failed),
    latest: newest.latest,
    paused: A.reduce(entries, 0, (sum, entry) => sum + entry.paused),
    url: newest.url,
  };
};

const byImportance = Order.combineAll([
  Order.mapInput(Order.Boolean, (notice: DownloadNotice) => notice.paused === 0),
  Order.mapInput(Order.Boolean, (notice: DownloadNotice) => (notice.cause?.kind ?? "other") === "other"),
  Order.mapInput(Order.flip(Order.Number), (notice: DownloadNotice) => notice.failed),
]);

const mergeByCause = (entries: ReadonlyArray<GroupCause>): ReadonlyArray<DownloadNotice> =>
  A.map(A.fromIterable(R.values(A.groupBy(entries, (entry) => entry.key))), (same) =>
    merge(causeFromKey(same[0].key), same)
  );

/** Several reasons without instructions become one notice, so that they cannot fill the list. */
const withoutClutter = (notices: ReadonlyArray<DownloadNotice>): ReadonlyArray<DownloadNotice> => {
  const isUnclear = (notice: DownloadNotice) => notice.cause?.kind === "other" && notice.paused === 0;
  const unclear = A.filter(notices, isUnclear);
  const entries = A.flatMap(unclear, (notice) => notice.entries);
  if (unclear.length < 2 || !A.isReadonlyArrayNonEmpty(entries)) return notices;
  return [...A.filter(notices, (notice) => !isUnclear(notice)), merge(null, entries)];
};

/** The failed rows whose cause no notice offers to retry. A notice for several reasons has no such button. */
const withoutNotice = <T extends NoticeRecord>(
  records: ReadonlyArray<T>,
  shown: ReadonlyArray<DownloadNotice>
): ReadonlyArray<T> => {
  const covered = MutableHashSet.fromIterable(
    A.flatMap(shown, (notice) => (notice.cause === null ? [] : A.map(notice.entries, entryId)))
  );
  return A.filter(records, (record) => {
    const { failedAt, group, key } = factsOf(record);
    if (failedAt === null) return false;
    return group === null || key === null || !MutableHashSet.has(covered, entryId({ group, key }));
  });
};

/**
 * The notices for the rows under one header. The most urgent comes first: paused downloads, then reasons that say
 * what to do, then the most failures. A header with a single download has none, because its row already shows the
 * reason.
 *
 * **Example** (A header without failures)
 *
 * ```ts
 * import { groupNotices, indexFailures } from "./DownloadNotices.model.js"
 * groupNotices({ dismissed: {}, index: indexFailures({ records: [] }), records: [] }).shown.length // => 0
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const groupNotices = <T extends NoticeRecord>(input: {
  readonly dismissed: NoticeDismissals;
  readonly index: FailureIndex;
  readonly records: ReadonlyArray<T>;
}): GroupNotices<T> => {
  const groups = MutableHashSet.empty<string>();
  for (const record of input.records) {
    const { group } = factsOf(record);
    if (group !== null && MutableHashSet.has(input.index.shared, group)) MutableHashSet.add(groups, group);
  }
  const entries = A.filter(input.index.causes, (entry) => MutableHashSet.has(groups, entry.group));
  const open = A.filter(entries, (entry) => !isDismissed(entry, input.dismissed));
  const hidden = A.filter(entries, (entry) => entry.paused > 0 && isDismissed(entry, input.dismissed));
  const shown = A.sort(withoutClutter(mergeByCause(open)), byImportance);
  return { shown, uncovered: withoutNotice(input.records, shown), waiting: mergeByCause(hidden) };
};

/**
 * Whether a group still has a notice that nobody dismissed.
 *
 * **Example** (Nothing failed)
 *
 * ```ts
 * import { hasOpenNotice, indexFailures } from "./DownloadNotices.model.js"
 * hasOpenNotice({ dismissed: {}, index: indexFailures({ records: [] }) }) // => false
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const hasOpenNotice = (input: { readonly dismissed: NoticeDismissals; readonly index: FailureIndex }): boolean =>
  A.some(
    input.index.causes,
    (entry) => MutableHashSet.has(input.index.shared, entry.group) && !isDismissed(entry, input.dismissed)
  );

/**
 * The dismissals after one more. The notice stays away until its cause makes another download fail. Entries whose
 * downloads are gone from the list are dropped.
 *
 * **Example** (Drop an old entry)
 *
 * ```ts
 * import { dismissNotice, indexFailures } from "./DownloadNotices.model.js"
 * const notice = { cause: null, detail: "", entries: [], failed: 0, latest: 0, paused: 0, url: "" }
 * dismissNotice({ dismissed: { "batch:old cookies": 1 }, index: indexFailures({ records: [] }), notice }) // => {}
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const dismissNotice = (input: {
  readonly dismissed: NoticeDismissals;
  readonly index: FailureIndex;
  readonly notice: DownloadNotice;
}): NoticeDismissals => {
  const present = MutableHashSet.fromIterable(A.map(input.index.causes, entryId));
  const kept = R.filter(input.dismissed, (_, id) => MutableHashSet.has(present, id));
  return A.reduce(input.notice.entries, kept, (all, entry) => ({ ...all, [entryId(entry)]: entry.latest }));
};

const decodeDismissals = S.decodeUnknownOption(S.fromJsonString(NoticeDismissals));
const encodeDismissals = S.encodeOption(S.fromJsonString(NoticeDismissals));

/**
 * Read the stored dismissals. Text from another version counts as none.
 *
 * **Example** (Start without dismissals)
 *
 * ```ts
 * import { parseDismissals } from "./DownloadNotices.model.js"
 * parseDismissals(null) // => {}
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const parseDismissals = (text: string | null): NoticeDismissals =>
  Option.getOrElse(decodeDismissals(text), () => ({}));

/**
 * Write the dismissals as the text that {@link parseDismissals} reads.
 *
 * **Example** (Store one dismissal)
 *
 * ```ts
 * import { printDismissals } from "./DownloadNotices.model.js"
 * printDismissals({ "batch:vsco-1 cookies": 5 }) // => '{"batch:vsco-1 cookies":5}'
 * ```
 *
 * @category codecs
 * @since 0.0.0
 */
export const printDismissals = (dismissed: NoticeDismissals): string =>
  Option.getOrElse(encodeDismissals(dismissed), () => "{}");
