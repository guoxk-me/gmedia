import { applyHlsLatencyUnits, chooseHlsPlayback } from '@guoxk/media-core'
import Hls, { type HlsConfig } from 'hls.js'
import type { VideoEngineAdapter } from '../../engine/video-engine-adapter'
import { GVideoError } from '../../errors/errors'
import { AdaptivePlaybackPreset, type AdaptiveContentType } from '../adaptive-video-types'
import { HlsVideoEngine } from './hls-video-engine'

export type { HlsConfig } from 'hls.js'
export type HlsPlaybackStrategy = 'native-first' | 'hls-first' | 'native-only' | 'hls-only'

export interface HlsAdapterOptions {
  /** Defaults to native-first. Native HLS leaves variant selection to the browser. */
  playbackStrategy?: HlsPlaybackStrategy
  contentType?: AdaptiveContentType
  preset?: AdaptivePlaybackPreset
  /** Explicit vendor settings override the selected preset and content type. */
  config?: Partial<HlsConfig>
}

const presets = {
  [AdaptivePlaybackPreset.FastStart]: { maxBufferLength: 12, maxStarvationDelay: 2, maxLoadingDelay: 2 },
  [AdaptivePlaybackPreset.Balanced]: { maxBufferLength: 30, maxStarvationDelay: 4, maxLoadingDelay: 4 },
  [AdaptivePlaybackPreset.Stable]: { maxBufferLength: 60, maxStarvationDelay: 8, maxLoadingDelay: 8 },
} satisfies Record<AdaptivePlaybackPreset, Partial<HlsConfig>>

const contentProfiles = {
  vod: { lowLatencyMode: false, backBufferLength: 30 },
  'long-form': { lowLatencyMode: false, backBufferLength: 120 },
  live: { lowLatencyMode: true, backBufferLength: 20, liveSyncDurationCount: 3 },
} satisfies Record<AdaptiveContentType, Partial<HlsConfig>>

/** Create an HLS adapter for VideoPlayer. This entry requires the hls.js peer. */
export function createHlsAdapter(options: HlsAdapterOptions = {}): VideoEngineAdapter {
  const strategy = options.playbackStrategy ?? 'native-first'
  const config: Partial<HlsConfig> = {
    ...presets[options.preset ?? AdaptivePlaybackPreset.Balanced],
    ...contentProfiles[options.contentType ?? 'vod'],
    ...options.config,
  }
  if (options.config) applyHlsLatencyUnits(config, options.config)
  function choosePlayback(element?: HTMLVideoElement) {
    return chooseHlsPlayback(strategy, {
      hasHlsRuntimeSupport: () => Hls.isSupported(),
      hasNativeHlsSupport: () => {
        // AI modified: reuse the engine's element and avoid a throwaway video when hls.js wins.
        const video = element ?? document.createElement('video')
        return video.canPlayType('application/vnd.apple.mpegurl') !== ''
          || video.canPlayType('application/x-mpegurl') !== ''
      },
    })
  }
  return {
    protocol: 'hls',
    isSupported: () => typeof document !== 'undefined' && !!choosePlayback(),
    createEngine() {
      const element = typeof document !== 'undefined' ? document.createElement('video') : undefined
      const implementation = element && choosePlayback(element)
      if (!element || !implementation) {
        throw new GVideoError('PROTOCOL_UNSUPPORTED', `HLS playback strategy ${strategy} is unavailable`)
      }
      return new HlsVideoEngine(element, implementation, config)
    },
  }
}
