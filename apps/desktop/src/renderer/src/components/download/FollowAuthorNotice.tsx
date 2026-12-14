import { ipcServices } from '@renderer/lib/ipc'
import {
  dismissFollowAuthorPromptAtom,
  followAuthorPromptStateAtom
} from '@renderer/store/follow-author-prompt'
import { FollowAuthorBanner } from '@vidbee/ui/components/ui/follow-author-banner'
import { shouldShowFollowAuthorPrompt } from '@vidbee/ui/lib/follow-author-prompt'
import { useAtomValue, useSetAtom } from 'jotai'

/**
 * Display a quiet GitHub follow reminder on Home after three successful downloads,
 * repeating after the cooldown window once dismissed.
 */
export function FollowAuthorNotice() {
  const state = useAtomValue(followAuthorPromptStateAtom)
  const dismiss = useSetAtom(dismissFollowAuthorPromptAtom)

  if (!shouldShowFollowAuthorPrompt(state)) {
    return null
  }

  /**
   * Open the GitHub profile in the system browser via the Electron main process.
   */
  const handleOpenUrl = (url: string): void => {
    void ipcServices.fs.openExternal(url)
  }

  /**
   * Snooze the prompt for the cooldown period after follow or dismissal.
   */
  const handleSnooze = (): void => {
    dismiss()
  }

  return (
    <FollowAuthorBanner
      className="mx-6 mb-3"
      onDismiss={handleSnooze}
      onFollow={handleSnooze}
      onOpenUrl={handleOpenUrl}
    />
  )
}
