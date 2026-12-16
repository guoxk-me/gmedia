interface TimeRange {
  start: number
  end: number
}

// AI modified: capture browser ranges before further buffering changes the element state.
export function mediaTimeRanges(timeRanges: TimeRanges): readonly TimeRange[] {
  const ranges: TimeRange[] = []
  for (let index = 0; index < timeRanges.length; index += 1) {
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
