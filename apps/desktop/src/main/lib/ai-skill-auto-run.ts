import { TRANSCRIBABLE_TASK_KINDS } from '@vidbee/task-queue'
import { AI_CHAT_PROMPT_ID } from '../../shared/ai-prompts'
import { readTranscriptWorkflowSkills } from '../../shared/transcript-workflow'
import { settingsManager } from '../settings'
import { scopedLoggers } from '../utils/logger'
import { openAgentThread, sendAgentMessage } from './agent-chat-runner'
import { aiStore } from './ai-store'
import { peekDesktopTaskQueueRef } from './queue-ref'
import type { TranscriptSnapshot } from './transcript-host'

/** Start requested or opted-in skills once on a usable transcript. */
export function runAutoSkillsForTranscript(
  snapshot: TranscriptSnapshot,
  requestedOnly = false
): void {
  if (
    snapshot.record?.resultKind !== 'transcript' ||
    !snapshot.record.segments.some((segment) => segment.text.trim())
  ) {
    return
  }
  const download = peekDesktopTaskQueueRef()?.get(snapshot.downloadTaskId)
  if (download?.status !== 'completed' || !TRANSCRIBABLE_TASK_KINDS.has(download.kind)) {
    return
  }
  const requested = new Set<string>(
    readTranscriptWorkflowSkills(download.input.options?.transcriptSkills)
  )
  for (const prompt of aiStore.getSnapshot().prompts) {
    const shouldRun = requested.has(prompt.name) || (!requestedOnly && prompt.autoRun)
    if (!shouldRun || prompt.skillError || prompt.name === AI_CHAT_PROMPT_ID) {
      continue
    }
    try {
      const thread = openAgentThread(download.id, prompt.name)
      if (thread.messages.length) {
        continue
      }
      sendAgentMessage(
        {
          downloadId: download.id,
          promptId: prompt.name,
          threadId: thread.id,
          uiLanguage: String(settingsManager.get('language') || 'en'),
          sourceTitle: snapshot.title ?? undefined
        },
        'automatic'
      )
    } catch (error) {
      scopedLoggers.ai.warn(
        `Automatic skill run failed: ${JSON.stringify({ downloadId: download.id, promptId: prompt.name, error: error instanceof Error ? error.message : String(error) })}`
      )
    }
  }
}
