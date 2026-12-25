interface QueueRecord {
  id: string
  /** Status in the queue. A resumed item keeps its last `subStatus` until it starts. */
  internalStatus?: string
  status: string
  subStatus?: string
  entryType: 'active' | 'history'
  batchId?: string
  playlistId?: string
  progress?: { percent?: number }
}

export interface DownloadQueueProgress {
  /** Unfinished live items: downloading, processing, queued or paused. */
  active: number
  /** The part of `active` that waits until someone resumes it. */
  paused: number
  /** completed + failed + cancelled. */
  finished: number
  completed: number
  failed: number
  cancelled: number
  /** finished + active; every item of the current batches. */
  total: number
  percent: number
}

const isFinished = (status: string): boolean =>
  status === 'completed' || status === 'error' || status === 'cancelled'

const isPaused = (record: QueueRecord): boolean =>
  record.status === 'pending' && (record.internalStatus ?? record.subStatus) === 'paused'

/** Summarize the live queue and finished items from its active batches. */
export const getDownloadQueueProgress = (
  records: readonly QueueRecord[]
): DownloadQueueProgress | null => {
  const activeRecords = records.filter(
    (record) => record.entryType === 'active' && !isFinished(record.status)
  )
  if (activeRecords.length === 0) {
    return null
  }
  const activeGroups = new Set(
    activeRecords
      .map((record) => record.batchId ?? record.playlistId)
      .filter((group): group is string => Boolean(group))
  )
  const current = new Map<string, QueueRecord>()
  for (const record of records) {
    const group = record.batchId ?? record.playlistId
    if (
      record.entryType === 'active' ||
      (record.entryType === 'history' && group !== undefined && activeGroups.has(group))
    ) {
      current.set(record.id, record)
    }
  }
  let completed = 0
  let failed = 0
  let cancelled = 0
  let partial = 0
  for (const record of current.values()) {
    if (record.status === 'completed') {
      completed += 1
    } else if (record.status === 'error') {
      failed += 1
    } else if (record.status === 'cancelled') {
      cancelled += 1
    } else {
      partial += Math.min(100, Math.max(0, record.progress?.percent ?? 0)) / 100
    }
  }
  const finished = completed + failed + cancelled
  return {
    active: activeRecords.length,
    paused: activeRecords.filter(isPaused).length,
    finished,
    completed,
    failed,
    cancelled,
    total: current.size,
    percent: current.size > 0 ? Math.round(((finished + partial) / current.size) * 100) : 0
  }
}
