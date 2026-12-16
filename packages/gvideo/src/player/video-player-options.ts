import type { VideoEngineAdapter } from '../engine/video-engine-adapter'
import type { PreloadMode } from '../engine/video-engine-types'
import type { VideoSourceInput } from '../source/video-source'

export interface VideoPlaylistTrack {
  readonly source: VideoSourceInput
  readonly fallbackSources?: readonly VideoSourceInput[]
  readonly metadata?: MediaMetadataInit
}

export interface VideoMediaSessionOptions {
  /** Default OS media metadata when the active track does not supply its own. */
  readonly metadata?: MediaMetadataInit
  /** Seconds to seek when the OS does not supply a step. Defaults to 10. */
  readonly seekOffset?: number
}

/** Observable phases of a video playback session. */
export type PlaybackState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'

/** Initial source, media element, protocol adapters and playback preferences. */
export interface VideoPlayerOptions {
  source?: VideoSourceInput
  /** Alternative sources for the same video in priority order. */
  fallbackSources?: readonly VideoSourceInput[]
  poster?: string
  /** Register system media controls for this player. Defaults to false. */
  mediaSession?: boolean | VideoMediaSessionOptions
  /** Use a caller-owned element instead of the default detached video. */
  element?: HTMLVideoElement
  /** Each adapter instance belongs to one live player. */
  adapters?: readonly VideoEngineAdapter[]
  preload?: PreloadMode
  /** Request playback after load, exposing browser policy rejections to the caller. */
  autoplay?: boolean
  /** Defaults to true so an external audio clock can own the audible track. */
  muted?: boolean
  loop?: boolean
  volume?: number
  playbackRate?: number
  preservesPitch?: boolean
  playsInline?: boolean
}
