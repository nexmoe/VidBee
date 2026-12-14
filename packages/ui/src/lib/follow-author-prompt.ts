export const FOLLOW_AUTHOR_GITHUB_URL = 'https://github.com/nexmoe'
export const FOLLOW_AUTHOR_DOWNLOAD_THRESHOLD = 3
export const FOLLOW_AUTHOR_COOLDOWN_DAYS = 60
export const FOLLOW_AUTHOR_COOLDOWN_MS = FOLLOW_AUTHOR_COOLDOWN_DAYS * 24 * 60 * 60 * 1000
export const FOLLOW_AUTHOR_STORAGE_KEY = 'vidbee.github-follow-prompt'

export interface FollowAuthorPromptState {
  completedDownloads: number
  dismissedAt: number | null
}

export interface FollowAuthorDownloadCandidate {
  id?: string
  status?: string
  taskKind?: string
  url?: string
}

export interface FollowAuthorStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface FollowAuthorSyncResult {
  seenIds: ReadonlySet<string>
  state: FollowAuthorPromptState
}

const DEFAULT_STATE: FollowAuthorPromptState = {
  completedDownloads: 0,
  dismissedAt: null
}

const NON_DOWNLOAD_TASK_KINDS = new Set(['conversion', 'model-download', 'transcription'])

/**
 * Resolve the browser storage handle when available.
 */
const resolveStorage = (storage?: FollowAuthorStorage | null): FollowAuthorStorage | null => {
  if (storage !== undefined) {
    return storage
  }
  return typeof localStorage === 'undefined' ? null : localStorage
}

/**
 * Normalize a persisted download count to a finite non-negative integer.
 */
const normalizeCount = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0
  }
  return Math.floor(value)
}

/**
 * Normalize a persisted dismissal timestamp to a finite non-negative integer, or null.
 */
const normalizeTimestamp = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null
  }
  return Math.floor(value)
}

/**
 * Return whether a download record should count toward the GitHub follow prompt threshold.
 */
export const isCountableCompletedDownload = (item: FollowAuthorDownloadCandidate): boolean => {
  if (item.status !== 'completed') {
    return false
  }
  if (item.taskKind && NON_DOWNLOAD_TASK_KINDS.has(item.taskKind)) {
    return false
  }
  if (typeof item.url === 'string' && item.url.trim().toLowerCase().startsWith('file://')) {
    return false
  }
  return true
}

/**
 * Load the persisted GitHub follow prompt state with graceful fallback on storage errors.
 */
export const loadFollowAuthorPromptState = (
  storage?: FollowAuthorStorage | null,
  now: number = Date.now()
): FollowAuthorPromptState => {
  const target = resolveStorage(storage)
  if (!target) {
    return DEFAULT_STATE
  }
  try {
    const raw = target.getItem(FOLLOW_AUTHOR_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_STATE
    }
    const parsed = JSON.parse(raw) as
      | (Partial<FollowAuthorPromptState> & { dismissed?: unknown })
      | null
    if (!parsed || typeof parsed !== 'object') {
      return DEFAULT_STATE
    }
    const dismissedAt =
      normalizeTimestamp(parsed.dismissedAt) ??
      (parsed.dismissed === true ? normalizeTimestamp(now) : null)
    return {
      completedDownloads: normalizeCount(parsed.completedDownloads),
      dismissedAt
    }
  } catch {
    return DEFAULT_STATE
  }
}

/**
 * Persist the GitHub follow prompt state, ignoring quota or privacy-mode storage failures.
 */
export const saveFollowAuthorPromptState = (
  state: FollowAuthorPromptState,
  storage?: FollowAuthorStorage | null
): void => {
  const target = resolveStorage(storage)
  if (!target) {
    return
  }
  try {
    target.setItem(
      FOLLOW_AUTHOR_STORAGE_KEY,
      JSON.stringify({
        completedDownloads: normalizeCount(state.completedDownloads),
        dismissedAt: normalizeTimestamp(state.dismissedAt)
      })
    )
  } catch {
    // Keep the prompt functional in memory when storage is unavailable.
  }
}

/**
 * Return whether the GitHub follow banner should currently be visible after threshold and cooldown.
 */
export const shouldShowFollowAuthorPrompt = (
  state: FollowAuthorPromptState,
  now: number = Date.now()
): boolean => {
  if (state.completedDownloads < FOLLOW_AUTHOR_DOWNLOAD_THRESHOLD) {
    return false
  }
  if (state.dismissedAt === null) {
    return true
  }
  return now - state.dismissedAt >= FOLLOW_AUTHOR_COOLDOWN_MS
}

/**
 * Reconcile the persisted counter with an initial completed-history snapshot.
 */
export const applyCompletedDownloadsFromHistory = (
  state: FollowAuthorPromptState,
  items: readonly FollowAuthorDownloadCandidate[],
  seenIds: ReadonlySet<string>
): FollowAuthorSyncResult => {
  let nextSeenIds: Set<string> | null = null
  let countableCount = 0

  for (const item of items) {
    if (!isCountableCompletedDownload(item)) {
      continue
    }
    countableCount += 1
    if (item.id && !seenIds.has(item.id)) {
      nextSeenIds ??= new Set(seenIds)
      nextSeenIds.add(item.id)
    }
  }

  const resolvedSeenIds = nextSeenIds ?? seenIds
  if (countableCount <= state.completedDownloads) {
    return { seenIds: resolvedSeenIds, state }
  }

  return {
    seenIds: resolvedSeenIds,
    state: {
      ...state,
      completedDownloads: countableCount
    }
  }
}

/**
 * Record one newly completed download without double-counting an already observed task id.
 */
export const recordCompletedDownload = (
  state: FollowAuthorPromptState,
  item: FollowAuthorDownloadCandidate,
  seenIds: ReadonlySet<string>
): FollowAuthorSyncResult => {
  if (!isCountableCompletedDownload(item)) {
    return { seenIds, state }
  }
  if (item.id && seenIds.has(item.id)) {
    return { seenIds, state }
  }

  let resolvedSeenIds = seenIds
  if (item.id) {
    const nextSeenIds = new Set(seenIds)
    nextSeenIds.add(item.id)
    resolvedSeenIds = nextSeenIds
  }

  return {
    seenIds: resolvedSeenIds,
    state: {
      ...state,
      completedDownloads: state.completedDownloads + 1
    }
  }
}

/**
 * Record any newly completed downloads from a refreshed list snapshot.
 */
export const recordCompletedDownloads = (
  state: FollowAuthorPromptState,
  items: readonly FollowAuthorDownloadCandidate[],
  seenIds: ReadonlySet<string>
): FollowAuthorSyncResult => {
  let currentState = state
  let currentSeenIds = seenIds

  for (const item of items) {
    const next = recordCompletedDownload(currentState, item, currentSeenIds)
    currentState = next.state
    currentSeenIds = next.seenIds
  }

  return { seenIds: currentSeenIds, state: currentState }
}

/**
 * Snooze the GitHub follow prompt for the cooldown window after follow or close.
 */
export const dismissFollowAuthorPrompt = (
  state: FollowAuthorPromptState,
  now: number = Date.now()
): FollowAuthorPromptState => ({
  ...state,
  dismissedAt: normalizeTimestamp(now) ?? Date.now()
})
