// @env browser

import type Hls from 'hls.js'
import type { HlsConfig, LoaderConfig, RetryConfig } from 'hls.js'
import type { AudioEngine } from '../../engine/audio-engine'
import type { AudioEngineAdapter } from '../../engine/audio-engine-adapter'
import type { AdaptiveContentType } from '../adaptive-audio-types'
import type { HlsEngineRuntime, HlsPlaybackImplementation } from './hls-audio-engine'
import { applyHlsLatencyUnits, chooseHlsPlayback } from '@guoxk/media-core'
import { GAudioError } from '../../errors/errors'
import { AdaptivePlaybackPreset } from '../adaptive-audio-types'
import { settingsWithChanges } from '../settings-with-changes'
import { HlsAudioEngine } from './hls-audio-engine'
import { hlsConfigForPlayback } from './hls-playback-config'

/** Determines whether HLS prefers native playback or `hls.js`. */
export type HlsPlaybackStrategy = 'native-first' | 'hls-first' | 'native-only' | 'hls-only'

/** Partial retry settings accepted by an HLS request policy override. */
export type HlsRetryConfigChanges = Partial<RetryConfig>
/** Partial loader settings with independently mergeable retry branches. */
export type HlsLoaderConfigChanges = Omit<Partial<LoaderConfig>, 'timeoutRetry' | 'errorRetry'> & {
  /** Retry behavior applied after a request timeout. */
  timeoutRetry?: HlsRetryConfigChanges | null
  /** Retry behavior applied after another request error. */
  errorRetry?: HlsRetryConfigChanges | null
}
/** Partial default loader policy for one HLS request category. */
export interface HlsLoadPolicyChanges {
  /** Overrides the retry and timeout policy shared by requests in this category. */
  default?: HlsLoaderConfigChanges
}

/** HLS constructor settings whose manifest, playlist, fragment, and key policies accept nested partial overrides. */
export type HlsAdapterConfig = Omit<
  Partial<HlsConfig>,
  'manifestLoadPolicy' | 'playlistLoadPolicy' | 'fragLoadPolicy' | 'keyLoadPolicy'
> & {
  /** Manifest request policy override. */
  manifestLoadPolicy?: HlsLoadPolicyChanges
  /** Media-playlist request policy override. */
  playlistLoadPolicy?: HlsLoadPolicyChanges
  /** Media-fragment request policy override. */
  fragLoadPolicy?: HlsLoadPolicyChanges
  /** Encryption-key request policy override. */
  keyLoadPolicy?: HlsLoadPolicyChanges
}

/** Controls when an HLS configuration update is applied. */
export interface HlsConfigUpdateOptions {
  /**
   * Apply on the next load or recreate the active `hls.js` engine immediately.
   *
   * @defaultValue `'next-load'`
   */
  apply?: 'next-load' | 'reload'
  /**
   * Restore the current playback position after an explicit reload.
   *
   * @defaultValue `true`
   */
  restorePosition?: boolean
  /** Resume playback after an explicit reload. Defaults to the pre-reload playback state. */
  resumePlayback?: boolean
}

/** Configures an adapter created by {@link createHlsAdapter}. */
export interface HlsAdapterOptions {
  /**
   * Content shape used to tune buffering, live latency, and retry behavior.
   *
   * @defaultValue `'vod'`
   */
  contentType?: AdaptiveContentType
  /**
   * Audio configuration profile applied before content type tuning and explicit `config` overrides.
   *
   * @defaultValue {@link AdaptivePlaybackPreset.Balanced}
   */
  preset?: AdaptivePlaybackPreset
  /**
   * Native and `hls.js` selection order.
   *
   * @defaultValue `'native-first'`
   */
  playbackStrategy?: HlsPlaybackStrategy
  /** Initial `hls.js` constructor configuration. Ignored when native HLS is selected. */
  config?: HlsAdapterConfig
}

/** HLS adapter with runtime configuration and implementation diagnostics. */
export interface HlsAudioAdapter extends AudioEngineAdapter {
  /** Active `hls.js` instance, or `undefined` before loading and during native HLS playback. */
  readonly hlsInstance: Hls | undefined
  /** Selected implementation for the active engine, or `undefined` when no engine is active. */
  readonly implementation: 'native' | 'hls.js' | undefined
  /**
   * Inspects future-engine settings without exposing the adapter's mutable configuration.
   *
   * @returns An isolated readonly copy of the configuration used for future `hls.js` engines.
   */
  getConfig: () => Readonly<Partial<HlsConfig>>
  /**
   * Updates configuration for future loads and optionally recreates the active `hls.js` engine.
   *
   * Reloading interrupts playback and does not preserve buffered segments, requests, estimates, or retry state.
   *
   * @param config `hls.js` settings to merge into the current configuration.
   * @param options Application timing and reload restoration behavior.
   * @returns A promise that resolves after an optional reload completes.
   */
  updateConfig: (config: HlsAdapterConfig, options?: HlsConfigUpdateOptions) => Promise<void>
}

export interface HlsAdapterRuntime extends HlsEngineRuntime {
  isSupported: () => boolean
}

interface HlsAdapterDependencies {
  audioElementFactory: () => HTMLAudioElement
  loadHlsRuntime: () => Promise<HlsAdapterRuntime>
  hasHlsRuntimeSupport: () => boolean
  hasNativeHlsSupport: () => boolean
}

export class HlsAudioAdapterImpl implements HlsAudioAdapter {
  readonly protocol = 'hls'
  hlsInstance: Hls | undefined
  implementation: 'native' | 'hls.js' | undefined

  private readonly playbackStrategy: HlsPlaybackStrategy
  private readonly dependencies: HlsAdapterDependencies
  private config: Partial<HlsConfig>
  private activeEngine?: HlsAudioEngine

  constructor(options: HlsAdapterOptions = {}, dependencies: HlsAdapterDependencies) {
    this.playbackStrategy = options.playbackStrategy ?? 'native-first'
    // AI modified: request policy overrides merge deeply without altering vendor callbacks or classes.
    this.config = settingsWithChanges(
      hlsConfigForPlayback(
        options.preset ?? AdaptivePlaybackPreset.Balanced,
        options.contentType ?? 'vod',
      ),
      options.config ?? {},
    )
    if (options.config)
      applyHlsLatencyUnits(this.config, options.config)
    this.dependencies = dependencies
  }

  isSupported(): boolean {
    return chooseHlsPlayback(this.playbackStrategy, this.dependencies) !== undefined
  }

  async createEngine(): Promise<AudioEngine> {
    const implementation = chooseHlsPlayback(this.playbackStrategy, this.dependencies)
    if (!implementation) {
      throw new GAudioError('PROTOCOL_UNSUPPORTED', `HLS strategy ${this.playbackStrategy} is not supported in this browser`)
    }

    if (implementation === 'native') {
      return this.createAudioEngine('native')
    }

    // AI modified: load hls.js only after HLS playback chooses the vendor runtime.
    const hlsRuntime = await this.dependencies.loadHlsRuntime()
    if (hlsRuntime.isSupported()) {
      return this.createAudioEngine('hls.js', hlsRuntime)
    }

    if (this.playbackStrategy === 'hls-first' && this.dependencies.hasNativeHlsSupport()) {
      return this.createAudioEngine('native')
    }

    throw new GAudioError('PROTOCOL_UNSUPPORTED', `HLS strategy ${this.playbackStrategy} is not supported in this browser`)
  }

  private createAudioEngine(
    implementation: HlsPlaybackImplementation,
    hlsRuntime?: HlsEngineRuntime,
  ): AudioEngine {
    const audioElement = this.dependencies.audioElementFactory()
    const engine = new HlsAudioEngine({
      implementation,
      config: settingsWithChanges<Partial<HlsConfig>>({}, this.config),
      audioElement,
      hlsRuntime,
      onHlsInstanceChange: (instance) => {
        if (this.activeEngine === engine) {
          this.hlsInstance = instance
        }
      },
      onDispose: () => {
        if (this.activeEngine === engine) {
          this.activeEngine = undefined
          this.hlsInstance = undefined
          this.implementation = undefined
        }
      },
    })
    this.activeEngine = engine
    this.implementation = implementation
    return engine
  }

  getConfig(): Readonly<Partial<HlsConfig>> {
    return settingsWithChanges<Partial<HlsConfig>>({}, this.config)
  }

  async updateConfig(config: HlsAdapterConfig, options: HlsConfigUpdateOptions = {}): Promise<void> {
    this.config = settingsWithChanges(this.config, config)
    applyHlsLatencyUnits(this.config, config)
    const nextConfig = settingsWithChanges<Partial<HlsConfig>>({}, this.config)
    this.activeEngine?.updateConfig(nextConfig)

    if (options.apply !== 'reload' || !this.activeEngine) {
      return
    }

    // AI modified: reload is explicit because many hls.js constructor options cannot change in place.
    await this.activeEngine.reload(nextConfig, {
      restorePosition: options.restorePosition ?? true,
      resumePlayback: options.resumePlayback,
    })
  }
}
