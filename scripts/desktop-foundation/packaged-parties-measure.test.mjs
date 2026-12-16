import { describe, expect, it, vi } from '@effect/vitest'
import { heartbeatEvidence, startHeartbeat } from './packaged-parties-measure.mjs'

describe('packaged Parties heartbeat evidence', () => {
  it('records deltas from the affected main timer interval only', () => {
    vi.useFakeTimers()
    try {
      let time = 100
      const stop = startHeartbeat(() => time, 10, {
        thresholdMs: 50, sample: () => ({ mainThreadCpuMs: time / 10, fsRead: time * 2 })
      })
      time = 110
      vi.advanceTimersByTime(10)
      time = 170
      vi.advanceTimersByTime(10)
      const ticks = stop()
      vi.advanceTimersByTime(100)
      expect(ticks).toEqual([
        { due: 110, at: 110, lateMs: 0 },
        { due: 120, at: 170, lateMs: 50, interval: { mainThreadCpuMs: 6, fsRead: 120 } }
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('retains both a cross-phase stall and a stall outside named phases', () => {
    const initialization = { name: 'initialize', start: 100, end: 150 }
    const sampling = { name: 'sample', start: 150, end: 300 }
    const checkpoint = { name: 'checkpoint', start: 300, end: 350 }
    const evidence = heartbeatEvidence([
      { due: 110, at: 111, lateMs: 1 },
      { due: 120, at: 235, lateMs: 115 },
      { due: 240, at: 240, lateMs: 0 },
      { due: 370, at: 430, lateMs: 60 }
    ], [initialization, sampling, checkpoint])

    expect(evidence.ticks).toBe(4)
    expect(evidence.maximum).toBe(115)
    expect(evidence.phases).toEqual([
      { ...initialization, ticks: 1, median: 1, p95: 1, maximum: 1 },
      { ...sampling, ticks: 2, median: 115, p95: 115, maximum: 115 },
      { ...checkpoint, ticks: 0, median: null, p95: null, maximum: null }
    ])
    expect(evidence.stalls).toEqual([
      { due: 120, at: 235, lateMs: 115, overlappingPhases: ['initialize', 'sample'] },
      { due: 370, at: 430, lateMs: 60, overlappingPhases: [] }
    ])
  })

  it('includes the 50 ms stall boundary and assigns a tick on a phase boundary once', () => {
    const evidence = heartbeatEvidence([{ due: 10, at: 60, lateMs: 50 }], [
      { name: 'sample', start: 0, end: 60 },
      { name: 'checkpoint', start: 60, end: 70 }
    ])
    expect(evidence.phases.map(phase => phase.ticks)).toEqual([0, 1])
    expect(evidence.stalls[0].overlappingPhases).toEqual(['sample', 'checkpoint'])
  })
})
