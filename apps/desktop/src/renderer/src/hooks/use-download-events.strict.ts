import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { useCallback, useEffect } from "react";

const isFinalStatus = (status: unknown): boolean =>
  status === "completed" || status === "error" || status === "cancelled";

const recordSchema = S.Record(S.String, S.Unknown);

const fieldsOf = (value: unknown): { readonly [key: string]: unknown } | undefined => {
  if (typeof value !== "object" || value === null || Arr.isArray(value)) return undefined;
  const decoded = S.decodeUnknownResult(recordSchema)(value);
  if (Result.isFailure(decoded)) return undefined;
  return decoded.success;
};

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const carried = (value: unknown): unknown => {
  if (value === null || value === undefined || value === false || value === "") return "";
  if (typeof value === "number") return value === 0 || Number.isNaN(value) ? "" : value;
  if (typeof value === "bigint") return value === 0n ? "" : value;
  return value;
};

const idOf = (value: unknown): string => text(value);

/**
 * Ports the download-event hook uses to reach today's IPC and Jotai writes.
 *
 * @category models
 * @since 0.0.0
 */
export interface DownloadEventPorts {
  readonly addDownload: (item: { readonly [key: string]: unknown }) => void;
  readonly addHistory: (item: { readonly [key: string]: unknown }) => void;
  readonly appendLog: (current: string, chunk: string) => string;
  readonly filePaths: (
    downloadPath: string,
    title: string,
    format: string,
    savedFileName: unknown,
    filePath: unknown
  ) => readonly string[];
  readonly hasActive: (id: string) => boolean;
  readonly invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>;
  readonly liveLog: (id: string) => string;
  readonly logError: (message: string, error: unknown) => void;
  readonly notificationsEnabled: boolean;
  readonly now: () => number;
  readonly off: (channel: string, subscription: unknown) => void;
  readonly on: (channel: string, callback: (payload: unknown) => void) => unknown;
  readonly removeDownload: (id: string) => void;
  readonly removeHistory: (id: string) => void;
  readonly translate: (key: string) => string;
  readonly updateDownload: (update: {
    readonly id: string;
    readonly changes: { readonly [key: string]: unknown };
  }) => void;
}

const historyFields = (value: unknown): { readonly [key: string]: unknown } | undefined => fieldsOf(value);

/**
 * Subscribe to the live download events and project them through the supplied ports.
 *
 * **Example** (Name the progress channel)
 *
 * ```ts
 * import { useDownloadEvents } from "./use-download-events.strict.js"
 * export const useEvents = useDownloadEvents;
 * void useEvents
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export const useDownloadEvents = (ports: DownloadEventPorts): void => {
  const syncHistoryItem = useCallback(
    (id: string): Promise<{ readonly [key: string]: unknown } | undefined> =>
      ports.invoke("history.getHistoryById", id).then(
        (value) => {
          const historyItem = historyFields(value);
          if (historyItem === undefined) return undefined;
          ports.addHistory(historyItem);
          if (isFinalStatus(historyItem.status)) ports.removeDownload(id);
          return historyItem;
        },
        (error: unknown) => {
          ports.logError("Failed to sync history item:", error);
          return undefined;
        }
      ),
    [ports]
  );

  useEffect(() => {
    const syncActiveDownloads = (): void => {
      ports.invoke("download.getActiveDownloads").then(
        (activeDownloads) => {
          if (Arr.isArray(activeDownloads) === false) return;
          for (const item of activeDownloads) {
            const record = fieldsOf(item);
            if (record !== undefined) ports.addDownload(record);
          }
        },
        (error: unknown) => {
          ports.logError("Failed to load active downloads:", error);
        }
      );
    };
    void syncActiveDownloads();
  }, [ports]);

  useEffect(() => {
    const handleStarted = (rawId: unknown) => {
      const id = typeof rawId === "string" ? rawId : "";
      if (id === "") return;
      ports.updateDownload({ id, changes: { status: "downloading", startedAt: ports.now() } });
    };

    const handleProgress = (rawData: unknown) => {
      const data = fieldsOf(rawData);
      const id = idOf(data?.id);
      if (id === "") return;
      const progress = fieldsOf(data?.progress) ?? {};
      const currentSpeed = carried(progress.currentSpeed);
      ports.updateDownload({
        id,
        changes: {
          progress: {
            percent: typeof progress.percent === "number" ? progress.percent : 0,
            currentSpeed,
            eta: carried(progress.eta),
            downloaded: carried(progress.downloaded),
            total: carried(progress.total),
          },
          speed: currentSpeed,
        },
      });
    };

    const handleLog = (rawData: unknown) => {
      const data = fieldsOf(rawData);
      const id = idOf(data?.id);
      if (id === "") return;
      const chunk = text(data?.chunk);
      ports.updateDownload({ id, changes: { ytDlpLog: ports.appendLog(ports.liveLog(id), chunk) } });
    };

    const handleCompleted = (rawId: unknown) => {
      const id = typeof rawId === "string" ? rawId : "";
      if (id === "") return;
      ports.updateDownload({ id, changes: { status: "completed", completedAt: ports.now() } });
      void syncHistoryItem(id).then((historyItem) => {
        const downloadPath = text(historyItem?.downloadPath);
        const title = text(historyItem?.title);
        if (downloadPath === "" || title === "") return;
        if (historyItem === undefined || historyItem.status !== "completed" || ports.notificationsEnabled === false)
          return;
        const savedFileName = typeof historyItem.savedFileName === "string" ? historyItem.savedFileName : undefined;
        const selected = fieldsOf(historyItem.selectedFormat);
        const selectedExt = typeof selected?.ext === "string" ? selected.ext : undefined;
        const savedParts = savedFileName === undefined ? undefined : Str.split(".")(savedFileName);
        const savedLast = savedParts === undefined ? "" : (savedParts[savedParts.length - 1] ?? "");
        const savedExtension = savedLast === "" ? "" : Str.toLowerCase(savedLast);
        const selectedExtension = selectedExt === undefined ? "" : Str.toLowerCase(selectedExt);
        const format =
          savedExtension !== ""
            ? savedExtension
            : selectedExtension !== ""
              ? selectedExtension
              : historyItem.type === "audio"
                ? "mp3"
                : "mp4";
        const filePath = typeof historyItem?.filePath === "string" ? historyItem.filePath : undefined;
        const paths = ports.filePaths(downloadPath, title, format, savedFileName, filePath);
        void ports.invoke(
          "fs.showDownloadCompletedNotification",
          title,
          ports.translate("notifications.downloadCompleted"),
          paths,
          downloadPath
        );
      });
    };

    const handleError = (rawData: unknown) => {
      const data = fieldsOf(rawData);
      const id = idOf(data?.id);
      if (id === "") return;
      const errorMessage = text(data?.error);
      ports.updateDownload({ id, changes: { status: "error", error: errorMessage } });
      void syncHistoryItem(id);
    };

    const handleCancelled = (rawId: unknown) => {
      const id = typeof rawId === "string" ? rawId : "";
      if (id === "") return;
      ports.removeDownload(id);
      ports.removeHistory(id);
    };

    const handleQueued = (rawItem: unknown) => {
      const item = fieldsOf(rawItem);
      const id = idOf(item?.id);
      if (item === undefined || id === "") return;
      if (ports.hasActive(id)) return;
      ports.addDownload(item);
    };

    const handleUpdated = (rawData: unknown) => {
      const data = fieldsOf(rawData);
      const id = idOf(data?.id);
      const updates = fieldsOf(data?.updates);
      if (id === "" || updates === undefined) return;
      ports.updateDownload({ id, changes: updates });
      if (isFinalStatus(updates.status)) void syncHistoryItem(id);
    };

    const listen = (name: string, callback: (payload: unknown) => void) => ports.on(`download:${name}`, callback);
    const queuedSubscription = listen("queued", handleQueued);
    const updatedSubscription = listen("updated", handleUpdated);
    const startedSubscription = listen("started", handleStarted);
    const progressSubscription = listen("progress", handleProgress);
    const logSubscription = listen("log", handleLog);
    const completedSubscription = listen("completed", handleCompleted);
    const errorSubscription = listen("error", handleError);
    const cancelledSubscription = listen("cancelled", handleCancelled);
    const removedSubscription = listen("removed", handleCancelled);
    return () => {
      ports.off(`download:queued`, queuedSubscription);
      ports.off(`download:updated`, updatedSubscription);
      ports.off(`download:started`, startedSubscription);
      ports.off(`download:progress`, progressSubscription);
      ports.off(`download:log`, logSubscription);
      ports.off(`download:completed`, completedSubscription);
      ports.off(`download:error`, errorSubscription);
      ports.off(`download:cancelled`, cancelledSubscription);
      ports.off(`download:removed`, removedSubscription);
    };
  }, [ports, syncHistoryItem]);
};
