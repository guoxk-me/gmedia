import type { DeepReadonly } from 'vue'

export interface Lyric {
  to: number
  from: number
  content: string
  location: number
}

export interface Subtitle {
  fontSize: string | null
  fontColor: string | null
  backgroundAlpha: string | null
  backgroundColor: string | null
  Stroke: string
  lang: string
  body: Lyric[]
  type: 'subtitle'
  version: string
}

export interface VideoSubtitle {
  lang: string
  label: string
}

export interface VideoInfo {
  name: string
  url: string
  type: 'mpd' | 'm3u8' | 'mp4' | 'flv'
  subtitles: VideoSubtitle[]
}

export interface Quality {
  label: string
  // representation is kept as unknown to avoid forcing dashjs/hls.js type deps
  representation?: unknown
}

export interface VideoOptions {
  autoplay: boolean
  muted: boolean
  loop: boolean
  preload: string
  volume?: number
}

// AI modified: expose a read-only view so hosts can follow the same state as the controls.
export interface GPlayerExposedState {
  readonly mouseInElement: boolean
  readonly mouseInVideo: boolean
  readonly controlsVisible: boolean
  readonly canplay: boolean
  readonly paused: boolean
  /** Playback position and duration use milliseconds. */
  readonly currentTime: number
  readonly duration: number
  /** Buffered and played fractions range from 0 to 1. */
  readonly bufferPercentage: number
  readonly playPercentage: number
  readonly currentQuality: Readonly<Quality> | null
  readonly isFullscreen: boolean
  readonly isPictureInPicture: boolean
  readonly volume: number
  readonly isShowSubtitles: boolean
  readonly doubleSubtitle: boolean
  readonly muted: boolean
  readonly preload: string
  readonly autoplay: boolean
  readonly currentVideo: DeepReadonly<VideoInfo> | null
  readonly index: number
}

export interface GPlayerInstance {
  readonly state: GPlayerExposedState
  togglePlay: () => void
  back: () => void
  forward: () => void
}

/**
 * A function that loads subtitle data for a given language and video name.
 * Implement this in your app and pass it to GPlayer via the `subtitleLoader` prop.
 *
 * @param lang - ISO 639-3 language code (e.g. 'cmn', 'kor', 'eng')
 * @param name - Video name identifier
 * @returns Promise resolving to a Subtitle object
 *
 * @example
 * const subtitleLoader: SubtitleLoader = async (lang, name) => {
 *   return await $fetch(`/api/lyric?lang=${lang}&name=${name}`)
 * }
 */
export type SubtitleLoader = (lang: string, name: string) => Promise<Subtitle>
