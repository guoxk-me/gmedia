interface TimeRange {
  start: number
  end: number
}

// AI modified: read the static snapshot's native length once, even with disjoint ranges.
export function mediaTimeRanges(timeRanges: TimeRanges): readonly TimeRange[] {
  const length = timeRanges.length
  const ranges: TimeRange[] = []
  for (let index = 0; index < length; index += 1) {
    ranges.push({
      start: timeRanges.start(index),
      end: timeRanges.end(index),
    })
  }
  return ranges
}

export function mediaElementErrorCode(mediaErrorCode: number | undefined) {
  switch (mediaErrorCode) {
    case 1:
      return 'LOAD_ABORTED'
    case 2:
      return 'NETWORK_ERROR'
    case 3:
      return 'DECODE_FAILED'
    case 4:
      return 'UNSUPPORTED_FORMAT'
    default:
      return 'ENGINE_ERROR'
  }
}

// AI modified: bound VOD by its duration, never by the prefix downloaded so far. Live windows can move.
export function mediaSeekTarget(element: Pick<HTMLMediaElement, 'duration' | 'seekable'>, seconds: number): number {
  const duration = element.duration
  if (Number.isFinite(duration))
    return Math.min(seconds, duration)
  if (duration === Infinity) {
    const ranges = element.seekable
    if (ranges.length)
      return Math.max(ranges.start(0), Math.min(seconds, ranges.end(ranges.length - 1)))
  }
  return seconds
}

// AI modified: compare against both bounds because privacy rounding can move the clock by 100 ms.
export function reachedMediaTime(position: number, target: number): boolean {
  return position >= target - 0.1 && position <= target + 0.1
}
