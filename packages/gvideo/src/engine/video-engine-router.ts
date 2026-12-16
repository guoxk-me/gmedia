import type { AdaptiveVideoProtocol, AdaptivePlaybackInfo, AdaptiveQualitySelection, AdaptiveVariant } from '../adapters/adaptive-video-types'
import type { VideoProtocol, VideoSource } from '../source/video-source'
import type { VideoEngine, VideoEngineEvents } from './video-engine'
import type { VideoEngineAdapter } from './video-engine-adapter'
import type { VideoFormatSupport, PreloadMode, TimeRange, VideoMetadata } from './video-engine-types'
import { releaseResources } from '@guoxk/media-core'
import { GVideoError } from '../errors/errors'
import { EventEmitter } from '../events/event-emitter'
import { videoProtocolForMimeType, resolveVideoProtocol } from '../source/video-protocol'
import { videoEngineEventNames } from './video-engine'
import { MediaElementVideoEngine } from './media-element-video-engine'

interface VideoEngineRouterOptions {
  adapters?: readonly VideoEngineAdapter[]
  mediaEngineFactory?: () => VideoEngine
}

interface VideoSettings {
  preload: PreloadMode
  autoplay: boolean
  volume: number
  isMuted: boolean
  isLooping: boolean
  playbackRate: number
  preservesPitch: boolean
  playsInline: boolean
}

const adapterOwners = new WeakMap<VideoEngineAdapter, VideoEngineRouter>()

/** Selects a protocol engine and reapplies player settings when the source changes. */
export class VideoEngineRouter implements VideoEngine {
  private readonly adapters = new Map<AdaptiveVideoProtocol, VideoEngineAdapter>()
  private readonly events = new EventEmitter<VideoEngineEvents>()
  private readonly mediaEngineFactory: () => VideoEngine
  private readonly settings: VideoSettings = {
    preload: 'metadata',
    autoplay: false,
    volume: 1,
    isMuted: true,
    isLooping: false,
    playbackRate: 1,
    preservesPitch: true,
    playsInline: true,
  }

  private activeEngine?: VideoEngine
  private activeProtocol?: VideoProtocol
  private isDisposed = false
  private engineGeneration = 0
  private readonly engineCleanup: Array<() => void> = []
  private isReleasing = false

  constructor(options: VideoEngineRouterOptions = {}) {
    this.mediaEngineFactory = options.mediaEngineFactory ?? (() => new MediaElementVideoEngine())
    const adapters = options.adapters ?? []
    const protocols = new Set<AdaptiveVideoProtocol>()

    for (const adapter of adapters) {
      if (protocols.has(adapter.protocol)) {
        throw new TypeError(`Only one ${adapter.protocol} adapter can be registered`)
      }
      if (adapterOwners.has(adapter)) {
        throw new TypeError(`The ${adapter.protocol} adapter is already registered with another player`)
      }
      protocols.add(adapter.protocol)
    }

    for (const adapter of adapters) {
      adapterOwners.set(adapter, this)
      this.adapters.set(adapter.protocol, adapter)
    }
  }

  async load(source: VideoSource): Promise<void> {
    const protocol = resolveVideoProtocol(source)
    const engine = this.engineForProtocol(protocol)
    await engine.load(source)
  }

  unload(): void {
    this.activeEngine?.unload()
  }

  async play(): Promise<void> {
    await this.requireActiveEngine().play()
  }

  pause(): void {
    this.activeEngine?.pause()
  }

  stop(): void {
    this.activeEngine?.stop()
  }

  async seek(seconds: number): Promise<void> {
    await this.requireActiveEngine().seek(seconds)
  }

  async fastSeek(seconds: number): Promise<void> {
    await this.requireActiveEngine().fastSeek(seconds)
  }

  setPreload(preload: PreloadMode): void {
    this.activeEngine?.setPreload(preload)
    this.settings.preload = preload
  }

  getPreload(): PreloadMode {
    return this.activeEngine?.getPreload() ?? this.settings.preload
  }

  setAutoplay(shouldAutoplay: boolean): void {
    this.activeEngine?.setAutoplay(shouldAutoplay)
    this.settings.autoplay = shouldAutoplay
  }

  getAutoplay(): boolean {
    return this.activeEngine?.getAutoplay() ?? this.settings.autoplay
  }

  setVolume(volume: number): void {
    this.activeEngine?.setVolume(volume)
    this.settings.volume = volume
  }

  getVolume(): number {
    return this.activeEngine?.getVolume() ?? this.settings.volume
  }

  setMuted(isMuted: boolean): void {
    this.activeEngine?.setMuted(isMuted)
    this.settings.isMuted = isMuted
  }

  isMuted(): boolean {
    return this.activeEngine?.isMuted() ?? this.settings.isMuted
  }

  setLoop(isLooping: boolean): void {
    this.activeEngine?.setLoop(isLooping)
    this.settings.isLooping = isLooping
  }

  isLooping(): boolean {
    return this.activeEngine?.isLooping() ?? this.settings.isLooping
  }

  setPlaybackRate(rate: number): void {
    this.activeEngine?.setPlaybackRate(rate)
    this.settings.playbackRate = rate
  }

  getPlaybackRate(): number {
    return this.activeEngine?.getPlaybackRate() ?? this.settings.playbackRate
  }

  setPreservesPitch(shouldPreservePitch: boolean): void {
    this.activeEngine?.setPreservesPitch(shouldPreservePitch)
    this.settings.preservesPitch = shouldPreservePitch
  }

  getPreservesPitch(): boolean {
    return this.activeEngine?.getPreservesPitch() ?? this.settings.preservesPitch
  }

  setPlaysInline(playsInline: boolean): void {
    this.activeEngine?.setPlaysInline(playsInline)
    this.settings.playsInline = playsInline
  }

  isPlaysInline(): boolean {
    return this.activeEngine?.isPlaysInline() ?? this.settings.playsInline
  }

  getMetadata(): VideoMetadata {
    return this.activeEngine?.getMetadata() ?? { width: 0, height: 0, duration: 0, readyState: 0 }
  }

  getVideoWidth(): number {
    return this.activeEngine?.getVideoWidth() ?? 0
  }

  getVideoHeight(): number {
    return this.activeEngine?.getVideoHeight() ?? 0
  }

  getReadyState(): number {
    return this.activeEngine?.getReadyState() ?? 0
  }

  getVideoElement(): HTMLVideoElement | undefined {
    return (this.activeEngine ?? this.engineForProtocol('media')).getVideoElement?.()
  }

  getCurrentTime(): number {
    return this.activeEngine?.getCurrentTime() ?? 0
  }

  getDuration(): number {
    return this.activeEngine?.getDuration() ?? 0
  }

  isPaused(): boolean {
    return this.activeEngine?.isPaused() ?? true
  }

  isEnded(): boolean {
    return this.activeEngine?.isEnded() ?? false
  }

  isSeeking(): boolean {
    return this.activeEngine?.isSeeking() ?? false
  }

  getBufferedRanges(): readonly TimeRange[] {
    return this.activeEngine?.getBufferedRanges() ?? []
  }

  getSeekableRanges(): readonly TimeRange[] {
    return this.activeEngine?.getSeekableRanges() ?? []
  }

  getPlayedRanges(): readonly TimeRange[] {
    return this.activeEngine?.getPlayedRanges() ?? []
  }

  canPlayType(mimeType: string): VideoFormatSupport {
    const protocol = videoProtocolForMimeType(mimeType)
    if (protocol && protocol !== 'media') {
      return this.adapters.get(protocol)?.isSupported() ? 'probably' : ''
    }
    return (this.activeEngine ?? this.engineForProtocol('media')).canPlayType(mimeType)
  }

  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.activeEngine?.getActiveAdaptivePlayback?.()
  }

  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    return this.activeEngine?.getAdaptiveVariants?.() ?? []
  }

  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    return this.activeEngine?.getAdaptiveQualitySelection?.() ?? 'auto'
  }

  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    if (!this.activeEngine?.setAdaptiveQuality) {
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Adaptive quality selection is unavailable for the active source')
    }

    await this.activeEngine.setAdaptiveQuality(variantId)
  }

  on<EventName extends keyof VideoEngineEvents>(
    eventName: EventName,
    handler: (payload: VideoEngineEvents[EventName]) => void,
  ): () => void {
    return this.events.on(eventName, handler)
  }

  dispose(): void {
    if (this.isReleasing) return
    this.isDisposed = true
    this.events.clear()
    this.releaseActiveEngine()
    // AI modified: retain ownership through failed cleanup and never release a subsequent owner's adapter.
    for (const adapter of this.adapters.values()) adapterOwners.delete(adapter)
    this.adapters.clear()
  }

  private releaseActiveEngine(): void {
    this.engineGeneration++
    const engine = this.activeEngine
    this.activeEngine = undefined
    this.activeProtocol = undefined
    if (engine) this.engineCleanup.push(() => engine.dispose())
    this.isReleasing = true
    try {
      releaseResources(this.engineCleanup)
    } finally {
      this.isReleasing = false
    }
  }

  private engineForProtocol(protocol: VideoProtocol): VideoEngine {
    if (this.isDisposed || this.isReleasing) {
      throw new GVideoError('ENGINE_ERROR', 'The video engine router has been disposed')
    }
    if (this.activeEngine && this.activeProtocol === protocol) {
      return this.activeEngine
    }

    let engine: VideoEngine
    if (protocol === 'media') {
      engine = this.mediaEngineFactory()
    }
    else {
      const adapter = this.adapters.get(protocol)
      if (!adapter) {
        throw new GVideoError('ADAPTER_UNAVAILABLE', `No ${protocol.toUpperCase()} adapter is registered`)
      }
      if (!adapter.isSupported()) {
        throw new GVideoError('PROTOCOL_UNSUPPORTED', `${protocol.toUpperCase()} playback is not supported in this browser`)
      }
      engine = adapter.createEngine()
    }

    this.replaceActiveEngine(engine, protocol)
    return engine
  }

  private replaceActiveEngine(engine: VideoEngine, protocol: VideoProtocol): void {
    // AI modified: keep provisional listeners separate so a failed switch can release both engines.
    const listeners: Array<() => void> = []
    try {
      this.releaseActiveEngine()
      this.applySettings(engine)
      this.bindActiveEngineEvents(engine, this.engineGeneration, listeners)
    } catch (cause) {
      this.engineGeneration++
      listeners.push(() => engine.dispose())
      try {
        releaseResources(listeners)
      } catch {
        this.engineCleanup.push(...listeners)
      }
      throw cause
    }
    this.engineCleanup.push(...listeners)
    this.activeEngine = engine
    this.activeProtocol = protocol
  }

  private applySettings(engine: VideoEngine): void {
    engine.setPreload(this.settings.preload)
    engine.setAutoplay(this.settings.autoplay)
    engine.setVolume(this.settings.volume)
    engine.setMuted(this.settings.isMuted)
    engine.setLoop(this.settings.isLooping)
    engine.setPlaybackRate(this.settings.playbackRate)
    engine.setPreservesPitch(this.settings.preservesPitch)
    engine.setPlaysInline(this.settings.playsInline)
  }

  private bindActiveEngineEvents(engine: VideoEngine, generation: number, listeners: Array<() => void>): void {
    const forward = <EventName extends keyof VideoEngineEvents>(eventName: EventName): void => {
      const removeListener = engine.on(eventName, (payload) => {
        if (generation === this.engineGeneration) {
          this.events.emit(eventName, payload)
        }
      })
      listeners.push(removeListener)
    }

    for (const eventName of videoEngineEventNames) {
      forward(eventName)
    }
  }

  private requireActiveEngine(): VideoEngine {
    if (!this.activeEngine) {
      throw new GVideoError('SOURCE_UNAVAILABLE', 'Video source is required before playback')
    }
    return this.activeEngine
  }
}
