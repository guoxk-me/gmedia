import { describe, expect, it } from 'vitest'
import { applyHlsLatencyUnits } from './index'

describe('choosing HLS live latency units', () => {
  const seconds = { liveSyncDuration: 4, liveMaxLatencyDuration: 12 }
  const counts = { liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 8 }

  it.each([
    [seconds, { liveSyncDurationCount: 2 }],
    [counts, { liveSyncDuration: 5 }],
  ])('drops both inherited limits when the target uses another unit', (defaults, changes) => {
    const config = { ...defaults, ...changes }
    applyHlsLatencyUnits(config, changes)
    expect(config).toEqual(changes)
  })

  it('preserves same-unit limits and leaves explicitly mixed input for hls.js to reject', () => {
    const config = { ...seconds, liveSyncDuration: 5 }
    applyHlsLatencyUnits(config, { liveSyncDuration: 5 })
    expect(config.liveMaxLatencyDuration).toBe(12)
    const mixed = { ...seconds, ...counts }
    applyHlsLatencyUnits(mixed, { ...mixed })
    expect(mixed).toEqual({ ...seconds, ...counts })
  })
})
