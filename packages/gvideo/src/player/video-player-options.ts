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

// AI modified: standalone declarations must not reference the private media-core package.
/** Local timings in milliseconds since the current load began, including automatic retries. */
export interface PlaybackDiagnostics {
  /** First ready state, including time spent opening backups. */
  readonly readyMs: number | undefined
  /** First confirmed playing state, including any delay before play was requested. */
  readonly firstPlayMs: number | undefined
  /** First video loadeddata event, or undefined for audio or until frame data is available. */
  readonly firstFrameMs: number | undefined
  /** Waiting intervals after playback began, excluding startup and seeking. */
  readonly stallCount: number
  /** Cumulative waiting time, including any ongoing stall. */
  readonly stallDurationMs: number
  /** Total number of automatic switches since the load began. */
  readonly fallbackCount: number
  /** Latest 16 switches in order, with zero-based candidate indices. */
  readonly fallbacks: readonly {
    /** Candidate that failed. */
    readonly fromIndex: number
    /** Backup selected next. */
    readonly toIndex: number
    /** Elapsed milliseconds when the switch began. */
    readonly atMs: number
    /** Failure that triggered this switch. */
    readonly errorCode: string
  }[]
  /** Latest fallback cause or player failure, retained after recovery. */
  readonly lastErrorCode: string | undefined
}
