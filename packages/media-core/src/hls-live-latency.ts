interface HlsLiveLatency {
  liveSyncDuration?: number
  liveMaxLatencyDuration?: number
  liveSyncDurationCount?: number
  liveMaxLatencyDurationCount?: number
}

// AI modified: hls.js rejects mixed units. Remove only inherited settings from the other unit.
export function applyHlsLatencyUnits(config: HlsLiveLatency, changes: HlsLiveLatency): void {
  const hasSeconds = changes.liveSyncDuration !== undefined || changes.liveMaxLatencyDuration !== undefined
  const hasCounts = changes.liveSyncDurationCount !== undefined || changes.liveMaxLatencyDurationCount !== undefined
  if (hasSeconds && !hasCounts) {
    delete config.liveSyncDurationCount
    delete config.liveMaxLatencyDurationCount
  }
  else if (hasCounts && !hasSeconds) {
    delete config.liveSyncDuration
    delete config.liveMaxLatencyDuration
  }
}
