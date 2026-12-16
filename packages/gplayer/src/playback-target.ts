// AI modified: both engines emit several notifications for a single change. Read the
// current player instead of replaying event payloads from a superseded source.
export const playbackEvents = [
  'statechange',
  'loadstart',
  'loadedmetadata',
  'durationchange',
  'canplay',
  'play',
  'playing',
  'pause',
  'waiting',
  'ended',
  'seeking',
  'seeked',
  'timeupdate',
  'bufferupdate',
  'volumechange',
  'ratechange',
  'adaptivechange',
  'manifestloaded',
  'variantchange',
] as const

type PlaybackEvent = typeof playbackEvents[number]
type PlaybackState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'
type PlaybackError = Error & { readonly code: string }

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

/** Read-only view of the attached player. Unknown duration gives zero progress. */
export interface PlayerSnapshot {
  readonly state: PlaybackState
  readonly hasSource: boolean
  readonly sourceUrl: string | undefined
  /** Zero-based position or -1 when no playlist entry is selected. */
  readonly playlistIndex: number
  /** Seconds, as reported by the attached player. */
  readonly currentTime: number
  readonly duration: number
  /** Fractions in [0, 1], or zero when the timeline is unknown. */
  readonly progress: number
  readonly bufferedProgress: number
  readonly isPaused: boolean
  readonly isSeeking: boolean
  readonly volume: number
  readonly isMuted: boolean
  readonly isLooping: boolean
  readonly playbackRate: number
  /** Selection policy ('auto' or the current manifest's variant ID), not the rendered quality. */
  readonly adaptiveQuality: string
  /** Original player error, when available, only while the player is in the error state. */
  readonly error: PlaybackError | undefined
}

// AI modified: keep source and playlist types specific to the attached player without importing either SDK.
/** Caller-owned playback contract. Positions and duration use seconds. Event registration returns an unsubscribe callback. */
export interface PlaybackTarget<Source, Track> {
  getState: () => PlaybackState
  /** Optional for custom targets and earlier SDKs. */
  getPlaybackDiagnostics?: () => PlaybackDiagnostics | undefined
  getSource: () => { readonly url?: string } | undefined
  getPlaylistIndex: () => number
  getCurrentTime: () => number
  getDuration: () => number
  getBufferedRanges: () => readonly { start: number, end: number }[]
  isPaused: () => boolean
  isSeeking: () => boolean
  getVolume: () => number
  isMuted: () => boolean
  isLooping: () => boolean
  getPlaybackRate: () => number
  getAdaptiveQualitySelection: () => string
  on: ((event: PlaybackEvent, listener: () => void) => () => void)
    & ((event: 'error', listener: (error: PlaybackError) => void) => () => void)
  setSource: (source: Source) => void
  setPlaylist: (tracks: readonly Track[], options?: { startIndex?: number }) => void
  next: (options?: { autoplay?: boolean }) => Promise<boolean>
  previous: (options?: { autoplay?: boolean }) => Promise<boolean>
  load: () => Promise<void>
  play: () => Promise<void>
  pause: () => void
  stop: () => void
  seek: (seconds: number) => Promise<void>
  setVolume: (volume: number) => void
  setMuted: (isMuted: boolean) => void
  setLoop: (isLooping: boolean) => void
  setPlaybackRate: (rate: number) => void
  setAdaptiveQuality: (variantId: string) => Promise<void>
}
