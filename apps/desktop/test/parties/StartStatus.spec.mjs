import { it } from '@effect/vitest'
import { expect, vi } from 'vitest'

const host = vi.hoisted(() => ({
  pending: undefined,
  ended: undefined,
  task: undefined
}))
vi.mock('../../src/main/lib/download-facade', () => ({
  downloadEngine: { getPendingStart: () => host.pending },
  prepareDownloadTaskInput: vi.fn()
}))
vi.mock('../../src/main/lib/legacy/StartOutcomes.driver', () => ({
  endedStart: () => host.ended
}))
vi.mock('../../src/main/lib/task-queue-host', () => ({
  getDesktopTaskQueue: () => ({
    get: () => host.task,
    list: () => ({ tasks: [] }),
    getTaskLog: async () => null
  })
}))
vi.mock('../../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../../src/main/lib/agent-tool-approval', () => ({ isOutsideDownloadPath: vi.fn() }))
vi.mock('../../src/main/lib/asr-model-task', () => ({ enqueueAsrModelDownload: vi.fn() }))
vi.mock('../../src/main/lib/database', () => ({ getDatabaseConnection: vi.fn() }))
vi.mock('../../src/main/lib/history-manager', () => ({ historyManager: {} }))
vi.mock('../../src/main/lib/subscriptions-host', () => ({
  getDesktopSubscriptions: vi.fn(),
  removeDesktopSubscription: vi.fn()
}))
vi.mock('../../src/main/lib/transcript-host', () => ({ startTranscriptionForDownload: vi.fn() }))

import { getAgentTask } from '../../src/main/lib/agent-management-host.js'

it('answers for a start that the queue does not hold', async () => {
  host.pending = {}
  expect(await getAgentTask('one')).toEqual({ id: 'one', status: 'starting' })
  host.pending = undefined
  host.ended = 'This video is private.'
  expect(await getAgentTask('one')).toEqual({
    id: 'one',
    status: 'failed',
    error: { message: 'This video is private.' }
  })
  host.ended = undefined
  await expect(getAgentTask('one')).rejects.toThrow('Task not found')
  // The queue knows better than an older note about the start.
  host.ended = 'This video is private.'
  host.task = {
    id: 'one',
    kind: 'video',
    status: 'completed',
    progress: {},
    input: { url: 'https://example.test/one', kind: 'video', options: {} }
  }
  expect(await getAgentTask('one')).toMatchObject({ id: 'one', status: 'completed' })
})
