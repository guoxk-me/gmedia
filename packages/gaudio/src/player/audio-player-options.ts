import type { AudioAnalyzer } from '../analysis/audio-analyzer'
import type { AudioEngine } from '../engine/audio-engine'
import type { AudioEngineAdapter } from '../engine/audio-engine-adapter'
import type { AudioCrossOriginMode, PreloadMode } from '../engine/audio-engine-types'
import type { AudioSourceInput } from '../source/audio-source'
import type { AudioMediaSessionOptions } from './browser-media-session'

/** Describes the current lifecycle state of an {@link AudioPlayer}. */
export type PlaybackState
  = | 'idle'
    | 'loading'
    | 'ready'
    | 'playing'
    | 'paused'
    | 'buffering'
    | 'ended'
    | 'error'

/** Context passed to custom player analyzer factories. */
export interface AudioPlayerAnalyzerContext {
  /** Engine currently owned by the player. */
  engine: AudioEngine
  /** Effective FFT size requested by player configuration. */
  fftSize: number
}

/**
 * Creates a custom analyzer for an {@link AudioPlayer}.
 *
 * @param context Active engine and effective analyzer settings for this load.
 * @returns A caller-owned analyzer, or `undefined` when analysis is unavailable.
 */
export type AudioPlayerAnalyzerFactory = (context: AudioPlayerAnalyzerContext) => AudioAnalyzer | undefined

/** Configures player-owned audio analysis. */
export interface AudioPlayerAnalyzerOptions {
  /**
   * Whether player-owned analysis should be created after a source loads.
   *
   * @defaultValue `true`
   */
  enabled?: boolean
  /**
   * FFT window size passed to the default or custom analyzer.
   *
   * @defaultValue `2048`
   */
  fftSize?: number
  /**
   * Custom analyzer factory for engines or Web Audio graphs owned by the application.
   *
   * When omitted, the player asks the active engine to create an analyzer.
   */
  createAnalyzer?: AudioPlayerAnalyzerFactory
}

/** Configures a new {@link AudioPlayer}. */
export interface AudioPlayerOptions {
  /** Initial source. It is not loaded until {@link AudioPlayer.load} or {@link AudioPlayer.play} runs. */
  source?: AudioSourceInput
  /**
   * Browser media CORS mode. Built-in player-owned analysis defaults to `'anonymous'`.
   * Otherwise omission preserves the engine's request policy. Use `'use-credentials'`
   * for cross-origin media that requires cookies and an explicit credentialed CORS response.
   * Custom engines and custom analyzer factories retain their own policy unless this is specified.
   */
  crossOrigin?: AudioCrossOriginMode
  /** Adaptive protocol adapters available to the internally managed engine router. */
  adapters?: readonly AudioEngineAdapter[]
  /**
   * Enables player-owned audio analysis.
   *
   * Use `true` for the default media-element analyzer, or pass options for FFT sizing and custom engine integration.
   */
  analyzer?: boolean | AudioPlayerAnalyzerOptions
  /**
   * Enables browser Media Session metadata and system media-key controls.
   *
   * Use `true` for default controls, or pass metadata and seek behavior.
   */
  mediaSession?: boolean | AudioMediaSessionOptions
  /**
   * Browser preload hint.
   *
   * @defaultValue `'metadata'`
   */
  preload?: PreloadMode
  /**
   * Whether {@link AudioPlayer.load} should attempt playback after loading.
   *
   * @defaultValue `false`
   */
  autoplay?: boolean
  /**
   * Whether audio output starts muted.
   *
   * @defaultValue `false`
   */
  muted?: boolean
  /**
   * Whether playback restarts automatically after reaching the end.
   *
   * @defaultValue `false`
   */
  loop?: boolean
  /**
   * Initial linear volume between `0` and `1`.
   *
   * @defaultValue `1`
   */
  volume?: number
  /**
   * Initial playback speed multiplier greater than `0`.
   *
   * @defaultValue `1`
   */
  playbackRate?: number
  /**
   * Whether pitch should remain stable when playback speed changes.
   *
   * @defaultValue `true`
   */
  preservesPitch?: boolean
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
