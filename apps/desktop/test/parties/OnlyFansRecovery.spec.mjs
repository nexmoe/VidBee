import { afterEach, expect, it } from '@effect/vitest'
import { vi } from 'vitest'
import { makeOnlyFansRecovery } from '../../src/main/lib/legacy/OnlyFansRecovery.driver'

const url = 'https://onlyfans.com/example'
const fixture = () => {
  const evidence = ['missing', 'missing', 'missing', 'never', 'never', 'unverified', 'unavailable']
  const items = evidence.map((state, index) => ({
    id: String(index + 1),
    state: 'available',
    downloaded: state !== 'never'
  }))
  const host = {
    items: () => items,
    mapping: vi.fn(() => true),
    directory: () => '/default',
    closing: () => false,
    verify: vi.fn(async (_url, selected) =>
      selected.map(({ id }) => ({ id, state: evidence[Number(id) - 1] }))
    ),
    restore: vi.fn(async (_url, id) => {
      evidence[Number(id) - 1] = 'active'
      return true
    }),
    enqueue: vi.fn(async ({ itemIds }) => {
      for (const id of itemIds) {
        evidence[Number(id) - 1] = 'active'
      }
      return { count: itemIds.length }
    })
  }
  const queue = makeOnlyFansRecovery(host)
  const command = (action, options = {}) => queue.command({ action, url, ...options })
  return { queue, command, host, items, evidence }
}
afterEach(() => vi.useRealTimers())

it('keeps a selection through closure, checks access and file state after release, and cancels by ID', async () => {
  vi.useFakeTimers()
  const { command, host, items, evidence } = fixture()
  expect(command('verify').checking).toBe(true)
  await vi.advanceTimersByTimeAsync(1)
  expect(command('status').files[0].state).toBe('missing')
  const pending = command('restore', {
    url: `${url}/media`,
    itemIds: ['1', '2', '3', '1'],
    customDownloadPath: '/chosen'
  }).requests[0]
  expect(pending.phase).toBe('waiting')
  const cancelled = command('download', { itemIds: ['4'] }).requests[0]
  command('cancel', { requestId: cancelled.id })
  expect(command('status', { url: 'https://onlyfans.com/other' }).requests).toEqual([])
  await vi.advanceTimersByTimeAsync(5000)
  expect(host.restore).not.toHaveBeenCalled()
  evidence[1] = 'present'
  items[2].state = 'locked'
  host.mapping.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(501)
  expect(host.restore).toHaveBeenCalledExactlyOnceWith(url, '1', '/chosen')
  expect(host.enqueue).not.toHaveBeenCalled()
  expect(command('status').requests).toMatchObject([
    { id: cancelled.id, phase: 'cancelled' },
    {
      id: pending.id,
      phase: 'done',
      queued: 1,
      failed: [],
      skipped: expect.arrayContaining([
        { id: '2', reason: 'present' },
        { id: '3', reason: 'access' }
      ])
    }
  ])
})

it('serializes automatic and manual selections across folders and keeps missing files out of new media', async () => {
  vi.useFakeTimers()
  const { queue, command, host } = fixture()
  command('download', { itemIds: ['4', '5'] })
  host.mapping.mockReturnValue(false)
  await queue.automatic({ url, itemIds: ['1', '4', '6', '7'], customDownloadPath: '/automatic' })
  await vi.advanceTimersByTimeAsync(501)
  expect(host.enqueue).toHaveBeenCalledTimes(2)
  expect(host.enqueue.mock.calls.map(([input]) => input)).toEqual([
    { url, itemIds: ['4'], customDownloadPath: '/automatic', newOnly: true },
    { url, itemIds: ['5'], customDownloadPath: '/default', newOnly: true }
  ])
  expect(command('status').requests[0]).toMatchObject({
    phase: 'done',
    queued: 1,
    skipped: [{ id: '4', reason: 'active' }]
  })
  expect(host.restore).not.toHaveBeenCalled()
})

it('reports failures independently and never restores inaccessible storage or absent receipts', async () => {
  vi.useFakeTimers()
  const { command, host } = fixture()
  host.restore.mockRejectedValueOnce(new Error('offline'))
  command('restore', { itemIds: ['1', '2', '6', '7'] })
  host.mapping.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(501)
  const result = command('status').requests[0]
  expect(result).toMatchObject({ phase: 'done', queued: 1, failed: [{ reason: 'failed' }] })
  expect(result.skipped).toEqual(
    expect.arrayContaining([
      { id: '6', reason: 'unverified' },
      { id: '7', reason: 'unavailable' }
    ])
  )
  expect(host.restore).toHaveBeenCalledTimes(2)
})

it('releases only the remaining items after a second map and keeps the original destination', async () => {
  vi.useFakeTimers()
  const { command, host } = fixture()
  host.mapping.mockReturnValue(false)
  host.restore.mockImplementationOnce(async () => {
    host.mapping.mockReturnValue(true)
    return true
  })
  command('restore', { itemIds: ['1', '2'] })
  await vi.advanceTimersByTimeAsync(1)
  expect(command('status').requests[0]).toMatchObject({ phase: 'waiting', queued: 1 })
  host.mapping.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(501)
  expect(command('status').requests[0]).toMatchObject({ phase: 'done', queued: 2 })
  expect(host.restore).toHaveBeenCalledTimes(2)
})

it('keeps the original selection when a second window submits overlapping IDs', async () => {
  vi.useFakeTimers()
  const { command, host } = fixture()
  command('restore', { itemIds: ['1'], customDownloadPath: '/first' })
  command('restore', { itemIds: ['1', '2'], customDownloadPath: '/second' })
  host.mapping.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(501)
  expect(host.restore.mock.calls).toEqual([
    [url, '1', '/first'],
    [url, '2', '/second']
  ])
  expect(command('status').requests[0]).toMatchObject({
    phase: 'done',
    queued: 1,
    skipped: [{ id: '1', reason: 'active' }]
  })
})
