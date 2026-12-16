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

export interface PlayerSnapshot {
  readonly state: PlaybackState
  readonly hasSource: boolean
  readonly sourceUrl: string | undefined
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
  readonly adaptiveQuality: string
  readonly error: PlaybackError | undefined
}

// AI modified: keep source and playlist types specific to the attached player without importing either SDK.
export interface PlaybackTarget<Source, Track> {
  getState: () => PlaybackState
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
