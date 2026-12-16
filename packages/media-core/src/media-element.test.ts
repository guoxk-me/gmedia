import { describe, expect, it } from 'vitest'
import { mediaElementErrorCode, mediaSeekTarget, mediaTimeRanges, reachedMediaTime } from './index'

describe('media element state', () => {
  it('keeps far VOD targets independent of the downloaded prefix and bounds live seeks', () => {
    const seekable = { length: 2, start: (index: number) => [10, 30][index], end: (index: number) => [20, 40][index] }
    expect(mediaSeekTarget({ duration: 300, seekable }, 240)).toBe(240)
    expect(mediaSeekTarget({ duration: 300, seekable }, 360)).toBe(300)
    expect(mediaSeekTarget({ duration: Number.NaN, seekable }, 240)).toBe(240)
    expect(mediaSeekTarget({ duration: Infinity, seekable }, 0)).toBe(10)
    expect(mediaSeekTarget({ duration: Infinity, seekable }, 240)).toBe(40)
    expect(mediaSeekTarget({ duration: Infinity, seekable: { ...seekable, length: 0 } }, 240)).toBe(240)
  })

  it('accepts 100 ms clock rounding in either direction but rejects missing or distant times', () => {
    expect(reachedMediaTime(25.1, 25)).toBe(true)
    expect(reachedMediaTime(24.9, 25)).toBe(true)
    expect(reachedMediaTime(24.89, 25)).toBe(false)
    expect(reachedMediaTime(25.11, 25)).toBe(false)
    expect(reachedMediaTime(Number.NaN, 25)).toBe(false)
  })

  it('captures disjoint ranges independently of later buffering', () => {
    let lengthReads = 0
    const starts = [0, 4.5]
    const ends = [2.25, 6]
    const buffered = {
      get length() {
        lengthReads++
        return starts.length
      },
      start: (index: number) => starts[index],
      end: (index: number) => ends[index],
    }

    const ranges = mediaTimeRanges(buffered)
    expect(lengthReads).toBe(1)
    starts.length = ends.length = 0

    expect(ranges).toEqual([{ start: 0, end: 2.25 }, { start: 4.5, end: 6 }])
    expect(mediaTimeRanges(buffered)).toEqual([])
  })

  it.each([
    [1, 'LOAD_ABORTED'],
    [2, 'NETWORK_ERROR'],
    [3, 'DECODE_FAILED'],
    [4, 'UNSUPPORTED_FORMAT'],
    [99, 'ENGINE_ERROR'],
    [undefined, 'ENGINE_ERROR'],
  ] as const)('interprets browser error code %s as %s', (code, expected) => {
    expect(mediaElementErrorCode(code)).toBe(expected)
  })
})
