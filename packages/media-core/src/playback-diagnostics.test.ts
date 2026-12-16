import { describe, expect, it } from 'vitest'
import { PlaybackMetrics } from './index'

describe('playback diagnostics', () => {
  it('retains the first milestones, including zero, across recovery and replay', () => {
    let now = 100
    const metrics = new PlaybackMetrics(() => now)
    metrics.recordState('ready')
    now += 6
    metrics.recordFrame()
    now += 4
    metrics.recordState('playing')
    now += 90
    metrics.recordFallback('NETWORK_ERROR')
    metrics.recordState('ready')
    metrics.recordFrame()
    metrics.recordState('playing')
    expect(metrics.snapshot()).toEqual({
      readyMs: 0,
      firstFrameMs: 6,
      firstPlayMs: 10,
      stallCount: 0,
      stallDurationMs: 0,
      fallbackCount: 1,
      fallbacks: [{ fromIndex: 0, toIndex: 1, atMs: 100, errorCode: 'NETWORK_ERROR' }],
      lastErrorCode: 'NETWORK_ERROR',
    })
  })

  it.each(['paused', 'ended', 'idle', 'ready', 'seeking', 'loading', 'error'] as const)('closes a stall on %s and waits for playback to resume', (boundary) => {
    let now = 0
    const metrics = new PlaybackMetrics(() => now)
    metrics.recordState('buffering')
    metrics.recordState('playing')
    metrics.recordState('buffering')
    now = 20
    metrics.recordState('buffering')
    const sample = metrics.snapshot()
    now = 30
    metrics.recordState(boundary)
    metrics.recordState('buffering')
    now = 100
    expect(sample).toMatchObject({ stallCount: 1, stallDurationMs: 20 })
    expect(metrics.snapshot()).toMatchObject({ stallCount: 1, stallDurationMs: 30 })
    metrics.recordState('playing')
    metrics.recordState('buffering')
    now += 5
    metrics.recordState('playing')
    expect(metrics.snapshot()).toMatchObject({ stallCount: 2, stallDurationMs: 35 })
  })

  it('bounds history without renumbering candidates or mutating previous reads', () => {
    let now = 0
    const metrics = new PlaybackMetrics(() => now)
    metrics.recordFallback('NETWORK_ERROR')
    const first = metrics.snapshot()
    for (now = 1; now <= 20; now++)
      metrics.recordFallback('MANIFEST_ERROR')
    metrics.recordError('DECODE_FAILED')
    const latest = metrics.snapshot()
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.fallbacks)).toBe(true)
    expect(Object.isFrozen(first.fallbacks[0])).toBe(true)
    expect(first.fallbacks).toHaveLength(1)
    expect(first.lastErrorCode).toBe('NETWORK_ERROR')
    expect(latest.lastErrorCode).toBe('DECODE_FAILED')
    expect(latest.fallbackCount).toBe(21)
    expect(latest.fallbacks).toHaveLength(16)
    expect(latest.fallbacks[0]).toEqual({ fromIndex: 5, toIndex: 6, atMs: 5, errorCode: 'MANIFEST_ERROR' })
    expect(latest.fallbacks.at(-1)).toEqual({ fromIndex: 20, toIndex: 21, atMs: 20, errorCode: 'MANIFEST_ERROR' })
  })
})
