import { describe, expect, it } from 'vitest'
import { mediaElementErrorCode, mediaTimeRanges } from './index'

describe('media element state', () => {
  it('captures disjoint ranges independently of later buffering', () => {
    const starts = [0, 4.5]
    const ends = [2.25, 6]
    const buffered = {
      get length() { return starts.length },
      start: (index: number) => starts[index],
      end: (index: number) => ends[index],
    }

    const ranges = mediaTimeRanges(buffered)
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
