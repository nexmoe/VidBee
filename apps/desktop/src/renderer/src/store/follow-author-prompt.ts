import {
  applyCompletedDownloadsFromHistory,
  dismissFollowAuthorPrompt,
  type FollowAuthorDownloadCandidate,
  type FollowAuthorPromptState,
  loadFollowAuthorPromptState,
  recordCompletedDownload,
  saveFollowAuthorPromptState,
  shouldShowFollowAuthorPrompt
} from '@vidbee/ui/lib/follow-author-prompt'
import { atom } from 'jotai'

const followAuthorPromptOverrideAtom = atom<FollowAuthorPromptState | null>(null)
const seenCompletedDownloadIdsAtom = atom<ReadonlySet<string>>(new Set<string>())

/**
 * Read the current GitHub follow prompt state, lazily hydrating from localStorage on first access.
 */
export const followAuthorPromptStateAtom = atom<FollowAuthorPromptState>(
  (get) => get(followAuthorPromptOverrideAtom) ?? loadFollowAuthorPromptState()
)

/**
 * Derive whether the quiet GitHub follow prompt should be displayed on Home.
 */
export const showFollowAuthorPromptAtom = atom<boolean>((get) =>
  shouldShowFollowAuthorPrompt(get(followAuthorPromptStateAtom))
)

/**
 * Reconcile the persisted completed-download counter with the initial history snapshot.
 */
export const syncFollowAuthorHistoryAtom = atom(
  null,
  (get, set, items: readonly FollowAuthorDownloadCandidate[]) => {
    const current = get(followAuthorPromptStateAtom)
    const seenIds = get(seenCompletedDownloadIdsAtom)
    const result = applyCompletedDownloadsFromHistory(current, items, seenIds)
    if (result.seenIds !== seenIds) {
      set(seenCompletedDownloadIdsAtom, result.seenIds)
    }
    if (result.state !== current) {
      saveFollowAuthorPromptState(result.state)
      set(followAuthorPromptOverrideAtom, result.state)
    }
  }
)

/**
 * Record one completed download event and reveal the prompt once the threshold is reached.
 */
export const recordFollowAuthorDownloadAtom = atom(
  null,
  (get, set, item: FollowAuthorDownloadCandidate) => {
    const current = get(followAuthorPromptStateAtom)
    const seenIds = get(seenCompletedDownloadIdsAtom)
    const result = recordCompletedDownload(current, item, seenIds)
    if (result.seenIds !== seenIds) {
      set(seenCompletedDownloadIdsAtom, result.seenIds)
    }
    if (result.state !== current) {
      saveFollowAuthorPromptState(result.state)
      set(followAuthorPromptOverrideAtom, result.state)
    }
  }
)

/**
 * Snooze the GitHub follow prompt for the cooldown window in both state and storage.
 */
export const dismissFollowAuthorPromptAtom = atom(null, (get, set, now?: number) => {
  const current = get(followAuthorPromptStateAtom)
  const next = dismissFollowAuthorPrompt(current, now)
  saveFollowAuthorPromptState(next)
  set(followAuthorPromptOverrideAtom, next)
})
