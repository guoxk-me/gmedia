import type { VideoEngineAdapter } from '../../engine/video-engine-adapter'
import { GVideoError } from '../../errors/errors'
import { DashVideoEngine, type DashAdapterOptions } from './dash-video-engine'

export type { DashAdapterOptions } from './dash-video-engine'

/** Creates a DASH adapter. The optional dashjs peer is loaded when a DASH source opens. */
export function createDashAdapter(options: DashAdapterOptions = {}): VideoEngineAdapter {
  const isSupported = () => typeof window !== 'undefined'
    && ('MediaSource' in window || 'ManagedMediaSource' in window || 'WebKitMediaSource' in window)
  return {
    protocol: 'dash',
    isSupported,
    createEngine(element?: HTMLVideoElement) {
      if (!isSupported()) throw new GVideoError('PROTOCOL_UNSUPPORTED', 'DASH requires Media Source Extensions')
      return new DashVideoEngine(options, element)
    },
  }
}
