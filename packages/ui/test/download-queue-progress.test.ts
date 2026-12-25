import assert from 'node:assert/strict'
import test from 'node:test'
import { getDownloadQueueProgress } from '../src/lib/download-queue-progress'

test('queue progress includes completed siblings but excludes old unrelated history', () => {
  const progress = getDownloadQueueProgress([
    { id: 'one', entryType: 'history', status: 'completed', batchId: 'current' },
    {
      id: 'two',
      entryType: 'active',
      status: 'downloading',
      batchId: 'current',
      progress: { percent: 50 }
    },
    { id: 'three', entryType: 'active', status: 'pending', batchId: 'current' },
    { id: 'old', entryType: 'history', status: 'completed', batchId: 'old' }
  ])
  assert.deepEqual(progress, {
    active: 2,
    paused: 0,
    finished: 1,
    completed: 1,
    failed: 0,
    cancelled: 0,
    total: 3,
    percent: 50
  })
  assert.equal(
    getDownloadQueueProgress([{ id: 'done', entryType: 'history', status: 'completed' }]),
    null
  )
})

test('queue progress splits finished items and accounts for every item', () => {
  const progress = getDownloadQueueProgress([
    { id: 'a', entryType: 'history', status: 'completed', batchId: 'b' },
    { id: 'b', entryType: 'history', status: 'error', batchId: 'b' },
    { id: 'c', entryType: 'history', status: 'cancelled', batchId: 'b' },
    { id: 'd', entryType: 'active', status: 'error', batchId: 'b' },
    { id: 'e', entryType: 'active', status: 'processing', batchId: 'b' },
    { id: 'f', entryType: 'active', status: 'pending', batchId: 'b' }
  ])
  assert.ok(progress)
  assert.deepEqual(
    { completed: progress.completed, failed: progress.failed, cancelled: progress.cancelled },
    { completed: 1, failed: 2, cancelled: 1 }
  )
  assert.equal(progress.finished, progress.completed + progress.failed + progress.cancelled)
  assert.equal(progress.finished + progress.active, progress.total)
  assert.equal(progress.total, 6)
})

test('queue progress counts paused items apart until the queue continues them', () => {
  const paused = { entryType: 'active' as const, status: 'pending', subStatus: 'paused' }
  const progress = getDownloadQueueProgress([
    { id: 'a', entryType: 'active', status: 'downloading' },
    { id: 'b', ...paused },
    { id: 'c', ...paused, internalStatus: 'paused' },
    { id: 'd', ...paused, internalStatus: 'queued' }
  ])
  assert.equal(progress?.active, 4)
  assert.equal(progress?.paused, 2)
})
