interface PlaybackTimeline {
  getDuration: () => number
  getSeekableRanges: () => readonly { start: number, end: number }[]
}

// AI modified: changing URLs cannot undo a caller cancellation or grant browser autoplay permission.
export function canTryFallback(code: string): boolean {
  return code !== 'LOAD_ABORTED' && code !== 'PLAYBACK_BLOCKED'
}

// AI modified: custom timeline queries can synchronously fail or replace the source before the seek starts.
export async function restorePlaybackPosition(
  timeline: PlaybackTimeline,
  position: number,
  isCurrent: () => boolean,
  seek: (seconds: number) => Promise<void>,
): Promise<void> {
  try {
    if (!Number.isFinite(position) || position <= 0 || !isCurrent())
      return
    if (!Number.isFinite(timeline.getDuration()) || !isCurrent())
      return
    const canSeek = timeline.getSeekableRanges().some(range => range.start <= position && position <= range.end)
    if (canSeek && isCurrent())
      await seek(position)
  }
  catch {
    // A best-effort seek may fail. Each player checks its buffered fatal error before publishing ready.
  }
}
