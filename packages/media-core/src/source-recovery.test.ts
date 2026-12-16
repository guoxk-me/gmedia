import { describe, expect, it, vi } from 'vitest'
import { canTryFallback, restorePlaybackPosition } from './index'

describe('source recovery', () => {
  it.each([
    ['LOAD_ABORTED', false],
    ['PLAYBACK_BLOCKED', false],
    ['NETWORK_ERROR', true],
    ['DECODE_FAILED', true],
    ['SEGMENT_ERROR', true],
    ['ENGINE_ERROR', true],
  ] as const)('decides whether %s can use a backup', (code, allowed) => {
    expect(canTryFallback(code)).toBe(allowed)
  })

  it('accepts both edges of disjoint seekable windows and skips gaps', async () => {
    const timeline = {
      getDuration: () => 60,
      getSeekableRanges: () => [{ start: 0, end: 5 }, { start: 12, end: 24 }],
    }
    const seek = vi.fn(async (_seconds: number) => {})
    for (const position of [0, 1, 5, 6, 12, 19, 24, 30, Number.NaN])
      await restorePlaybackPosition(timeline, position, () => true, seek)
    expect(seek.mock.calls).toEqual([[1], [5], [12], [19], [24]])
  })

  it('skips timeline reads for a reset position and range reads for live streams', async () => {
    const timeline = {
      getDuration: vi.fn(() => Infinity),
      getSeekableRanges: vi.fn(() => [{ start: 0, end: 20 }]),
    }
    const seek = vi.fn()
    for (const position of [0, -1, Number.NaN, Infinity])
      await restorePlaybackPosition(timeline, position, () => true, seek)
    await restorePlaybackPosition(timeline, 12, () => false, seek)
    expect(timeline.getDuration).not.toHaveBeenCalled()
    await restorePlaybackPosition(timeline, 12, () => true, seek)
    expect(timeline.getSeekableRanges).not.toHaveBeenCalled()
    expect(seek).not.toHaveBeenCalled()
  })

  it('stops reading a stale timeline after either query transfers ownership', async () => {
    for (const phase of ['duration', 'ranges']) {
      let isCurrent = true
      const timeline = {
        getDuration() {
          isCurrent = phase !== 'duration'
          return 60
        },
        getSeekableRanges: vi.fn(() => {
          isCurrent = false
          return [{ start: 0, end: 60 }]
        }),
      }
      const seek = vi.fn()
      await restorePlaybackPosition(timeline, 12, () => isCurrent, seek)
      expect(timeline.getSeekableRanges).toHaveBeenCalledTimes(phase === 'duration' ? 0 : 1)
      expect(seek).not.toHaveBeenCalled()
    }
  })

  it('allows playback to continue after a nonfatal seek failure', async () => {
    const timeline = { getDuration: () => 60, getSeekableRanges: () => [{ start: 0, end: 60 }] }
    const seek = vi.fn().mockRejectedValue(new Error('Seek unavailable'))
    await expect(restorePlaybackPosition(timeline, 12, () => true, seek)).resolves.toBeUndefined()
    expect(seek).toHaveBeenCalledExactlyOnceWith(12)
  })
})
