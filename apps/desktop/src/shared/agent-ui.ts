import type { AgentUiTaskFacts } from '@vidbee/core/agent-ui'
import type { TaskKind, TaskStatus } from '@vidbee/task-queue'
import type { DownloadItem } from './types'

// biome-ignore lint/performance/noBarrelFile: Preserve the Desktop entry point for shared card validation.
export * from '@vidbee/core/agent-ui'
export { agentUiCatalog } from '@vidbee/ui/lib/agent-ui'

/** Native task projection used by Desktop's existing download cards. */
export interface AgentUiTask extends AgentUiTaskFacts {
  kind: TaskKind
  status: TaskStatus
  download?: Omit<DownloadItem, 'ytDlpCommand' | 'ytDlpLog' | 'error' | 'downloadPath'>
}
