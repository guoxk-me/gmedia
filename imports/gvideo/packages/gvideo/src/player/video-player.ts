import type { AdaptivePlaybackInfo, AdaptiveQualitySelection, AdaptiveVariant } from '../adapters/adaptive-video-types'
import type { VideoEngine, VideoEngineEvents } from '../engine/video-engine'
import type { PreloadMode, TimeRange, VideoFormatSupport, VideoMetadata } from '../engine/video-engine-types'
import type { VideoFrameDrawOptions, VideoFrameDrawResult } from '../rendering/video-frame-renderer'
import { captureVideoFrame, type FrameCaptureOptions } from '../rendering/frame-capture'
import { observeVideoFrames, type FrameObserverOptions, type VideoFrameObservation } from '../rendering/frame-observer'
import type { VideoSource, VideoSourceInput } from '../source/video-source'
import type { VideoPlayerEvents } from './video-player-events'
import type { PlaybackState, VideoPlayerOptions, VideoPlaylistTrack } from './video-player-options'
import { BrowserMediaSession } from './browser-media-session'
import { MediaElementVideoEngine } from '../engine/media-element-video-engine'
import { videoEngineEventNames } from '../engine/video-engine'
import { VideoEngineRouter } from '../engine/video-engine-router'
import { GVideoError } from '../errors/errors'
import { EventEmitter } from '../events/event-emitter'
import { VideoFrameRenderer } from '../rendering/video-frame-renderer'
import { HttpVideoSource } from '../source/http-video-source'

const playbackStates: Partial<Record<keyof VideoEngineEvents, PlaybackState>> = {
  playing: 'playing',
  pause: 'paused',
  waiting: 'buffering',
  ended: 'ended',
  error: 'error',
}

interface PlaybackAttempt {
  completion: Promise<void>
  recovery?: Promise<void>
}

/** Loads, plays and observes one video source at a time. */
export class VideoPlayer {
  private readonly engine: VideoEngine
  private readonly events = new EventEmitter<VideoPlayerEvents>()
  private readonly removeEngineListeners: Array<() => void> = []
  private source?: VideoSource
  private sourceCandidates: VideoSource[] = []
  private candidateIndex = 0
  private playlist: readonly VideoPlaylistTrack[] = []
  private playlistIndex = -1
  private lastPosition = 0
  private poster?: string
  private posterElement?: HTMLVideoElement
  private frameSession?: AbortController
  private readonly mediaSession?: BrowserMediaSession
  private state: PlaybackState = 'idle'
  private loadRequestId = 0
  private playbackIntent = 0
  private engineErrorCount = 0
  private metadataLoad?: Promise<void>
  private playbackAttempt?: PlaybackAttempt
  private hasLoadedSource = false
  private isDisposed = false
  private shouldAutoplay: boolean

  /** Supply one playback backend: an existing element, protocol adapters, or an explicit engine. */
  constructor(options: VideoPlayerOptions = {}, engine?: VideoEngine) {
    if ((options.element && engine) || (options.adapters?.length && (engine || options.element))) {
      throw new TypeError('An element, custom engine and protocol adapters are mutually exclusive')
    }
    this.engine = engine ?? new VideoEngineRouter({
      adapters: options.adapters,
      mediaEngineFactory: () => new MediaElementVideoEngine(options.element),
    })
    this.shouldAutoplay = options.autoplay ?? false
    this.poster = options.poster
    try {
      if (options.source !== undefined) this.setSource(options.source, options.fallbackSources)
      this.setPreload(options.preload ?? 'metadata')
      // AI modified: only the player requests autoplay so a blocked attempt is observable.
      this.engine.setAutoplay(false)
      this.setMuted(options.muted ?? true)
      this.setLoop(options.loop ?? false)
      this.setVolume(options.volume ?? 1)
      this.setPlaybackRate(options.playbackRate ?? 1)
      this.setPreservesPitch(options.preservesPitch ?? true)
      this.setPlaysInline(options.playsInline ?? true)
      // A supplied DOM element must reflect the requested settings before the first load.
      if (options.element) this.getVideoElement()
      for (const name of videoEngineEventNames) this.listenToEngine(name)
      if (options.mediaSession) this.mediaSession = new BrowserMediaSession(this, options.mediaSession === true ? {} : options.mediaSession)
    } catch (cause) {
      for (const remove of this.removeEngineListeners) remove()
      if (!engine) this.engine.dispose()
      throw cause
    }
  }

  /** Current public lifecycle state. */
  getState(): PlaybackState {
    return this.state
  }

  /** Configured source, including when unloaded. */
  getSource(): VideoSource | undefined {
    return this.source
  }

  /** Select a source and release the preceding load. Call load() or play() to open it. */
  setSource(input: VideoSourceInput, fallbackSources: readonly VideoSourceInput[] = []): void {
    this.requireLivePlayer()
    this.playlist = []
    this.playlistIndex = -1
    this.selectSources(input, fallbackSources)
  }

  /** Select a playlist entry without loading. The player advances on ended unless looping. */
  setPlaylist(tracks: readonly VideoPlaylistTrack[], options: { startIndex?: number } = {}): void {
    this.requireLivePlayer()
    const index = options.startIndex ?? 0
    if (!Number.isInteger(index) || index < 0 || (tracks.length ? index >= tracks.length : index !== 0)) {
      throw new RangeError('Playlist start index must reference an existing track')
    }
    this.playlist = tracks.map(track => ({ ...track, fallbackSources: track.fallbackSources?.slice() }))
    this.playlistIndex = tracks.length ? index : -1
    const track = this.playlist[index]
    this.selectSources(track?.source, track?.fallbackSources)
  }

  getPlaylist(): readonly VideoPlaylistTrack[] {
    return this.playlist
  }

  /** Index of the selected episode, or -1 for a direct source. */
  getPlaylistIndex(): number {
    return this.playlistIndex
  }

  /** Load the next track. Resolves false at the end of the list. */
  next(options: { autoplay?: boolean } = {}): Promise<boolean> {
    return this.moveToTrack(this.playlistIndex + 1, options.autoplay ?? false)
  }

  /** Load the previous track. Resolves false at the beginning of the list. */
  previous(options: { autoplay?: boolean } = {}): Promise<boolean> {
    return this.moveToTrack(this.playlistIndex - 1, options.autoplay ?? false)
  }

  private async moveToTrack(index: number, shouldPlay: boolean): Promise<boolean> {
    this.requireLivePlayer()
    const track = this.playlist[index]
    if (!track) return false
    this.playlistIndex = index
    this.selectSources(track.source, track.fallbackSources)
    const intent = this.playbackIntent
    await this.beginMetadataLoad()
    if (shouldPlay && intent === this.playbackIntent) await this.startPlayback()
    return true
  }

  private selectSources(primary?: VideoSourceInput, fallbacks: readonly VideoSourceInput[] = []): void {
    // AI modified: reloads always start at the primary URL, while getSource exposes the active candidate.
    this.sourceCandidates = primary === undefined ? [] : [primary, ...fallbacks].map(source =>
      typeof source === 'string' || !('open' in source) ? new HttpVideoSource(source) : source)
    this.candidateIndex = 0
    this.source = this.sourceCandidates[0]
    this.mediaSession?.setMetadata(this.playlist[this.playlistIndex]?.metadata)
    this.unload()
  }

  /** Release current media resources and retain the selected source for a later load. */
  unload(): void {
    this.endFrameSession()
    this.loadRequestId++
    this.playbackIntent++
    this.metadataLoad = undefined
    this.playbackAttempt = undefined
    this.hasLoadedSource = false
    this.lastPosition = 0
    this.engine.unload()
    this.setState('idle')
  }

  /** Reload the configured source, wait for metadata, then attempt enabled autoplay. */
  async load(): Promise<void> {
    this.requireLivePlayer()
    const intent = ++this.playbackIntent
    await this.beginMetadataLoad()
    if (this.shouldAutoplay && intent === this.playbackIntent) await this.startPlayback()
  }

  /** Play the current source, loading metadata first if necessary. */
  async play(): Promise<void> {
    this.requireLivePlayer()
    const intent = this.playbackIntent
    if (!this.hasLoadedSource) await (this.metadataLoad ?? this.beginMetadataLoad())
    if (intent === this.playbackIntent) await this.startPlayback()
  }

  /** Pause at the current position, including a pending autoplay request. */
  pause(): void {
    this.playbackIntent++
    this.playbackAttempt = undefined
    this.engine.pause()
  }

  /** Return a loaded video to its start or cancel an unfinished load. */
  stop(): void {
    if (!this.hasLoadedSource) {
      this.unload()
      return
    }
    this.playbackIntent++
    this.playbackAttempt = undefined
    this.engine.stop()
    // AI modified: a failure before the queued seeked event must recover at the stopped position.
    this.lastPosition = 0
    this.setState('ready')
  }

  /** Wait until an exact seek to a non-negative number of seconds completes. */
  async seek(seconds: number): Promise<void> {
    this.checkSeekPosition(seconds)
    await this.engine.seek(seconds)
  }

  /** Prefer the browser's faster approximate seek when available. */
  async fastSeek(seconds: number): Promise<void> {
    this.checkSeekPosition(seconds)
    await this.engine.fastSeek(seconds)
  }

  /** Width, height, duration in seconds and HTML media readiness at the time of the call. */
  getMetadata(): VideoMetadata {
    return this.engine.getMetadata()
  }

  /** Intrinsic video width in pixels. */
  getVideoWidth(): number {
    return this.engine.getVideoWidth()
  }

  /** Intrinsic video height in pixels. */
  getVideoHeight(): number {
    return this.engine.getVideoHeight()
  }

  /** Current HTML media readiness level. */
  getReadyState(): number {
    return this.engine.getReadyState()
  }

  /** Element available for DOM mounting or rendering, if supported by the active engine. */
  getVideoElement(): HTMLVideoElement | undefined {
    const element = this.engine.getVideoElement?.()
    if (this.poster !== undefined && element && element !== this.posterElement) {
      // AI modified: adapters may replace the element when switching playback protocols.
      if (this.poster) element.poster = this.poster
      else element.removeAttribute('poster')
      this.posterElement = element
    }
    return element
  }

  /** Sets the native video poster. An empty string clears it. */
  setPoster(url: string): void {
    this.requireLivePlayer()
    this.poster = url
    this.posterElement = undefined
    this.getVideoElement()
  }

  getPoster(): string {
    return this.poster ?? this.getVideoElement()?.poster ?? ''
  }

  /** Available native subtitle and caption tracks for the currently mounted video. */
  getTextTracks(): readonly TextTrack[] {
    const tracks = this.getVideoElement()?.textTracks
    return tracks ? Array.from(tracks).filter(track => track.kind === 'subtitles' || track.kind === 'captions') : []
  }

  /** Show one of the current tracks, or pass null to turn subtitles off. */
  selectTextTrack(track: TextTrack | null): void {
    this.requireLivePlayer()
    const tracks = this.getTextTracks()
    if (track !== null && !tracks.includes(track)) throw new RangeError('Select a subtitle or caption track from the current video')
    for (const subtitle of tracks) subtitle.mode = subtitle === track ? 'showing' : 'disabled'
  }

  canPictureInPicture(): boolean {
    const element = this.getVideoElement()
    return !!element?.ownerDocument?.pictureInPictureEnabled && !element.disablePictureInPicture && typeof element.requestPictureInPicture === 'function'
  }

  /** Request native picture-in-picture from a user activation. */
  async requestPictureInPicture(): Promise<PictureInPictureWindow> {
    this.requireLivePlayer()
    const element = this.getVideoElement()
    if (!element || !this.canPictureInPicture()) throw new GVideoError('ENGINE_ERROR', 'Picture-in-picture is unavailable')
    return element.requestPictureInPicture()
  }

  /** Exit only if this player's video owns the current PiP window. */
  async exitPictureInPicture(): Promise<void> {
    this.requireLivePlayer()
    const element = this.getVideoElement()
    if (element && element.ownerDocument?.pictureInPictureElement === element) await element.ownerDocument.exitPictureInPicture()
  }

  /** Draw one decoded frame, optionally cropping or compositing into an existing canvas. */
  drawToCanvas(canvas: HTMLCanvasElement, options?: VideoFrameDrawOptions): VideoFrameDrawResult {
    return new VideoFrameRenderer(this.requireFrameElement()).drawToCanvas(canvas, options)
  }

  /** Observe the loaded source until unsubscribe, replacement, failure or disposal. */
  observeFrames(listener: (frame: VideoFrameObservation) => void, options: FrameObserverOptions = {}): () => void {
    const element = this.requireFrameElement()
    this.frameSession ??= new AbortController()
    return observeVideoFrames(element, listener, options, this.frameSession.signal)
  }

  /** Native cumulative playback counters, or undefined when unsupported. */
  getPlaybackQuality(): VideoPlaybackQuality | undefined {
    this.requireLivePlayer()
    return this.getVideoElement()?.getVideoPlaybackQuality?.()
  }

  /** Capture the current frame or seek to a time in seconds. Close returned bitmaps after use. */
  captureFrame(options?: FrameCaptureOptions & { output?: 'blob' }): Promise<Blob>
  captureFrame(options: FrameCaptureOptions & { output: 'dataURL' }): Promise<string>
  captureFrame(options: FrameCaptureOptions & { output: 'imageBitmap' }): Promise<ImageBitmap>
  captureFrame(options: FrameCaptureOptions): Promise<Blob | string | ImageBitmap>
  async captureFrame(options: FrameCaptureOptions = {}): Promise<Blob | string | ImageBitmap> {
    const element = this.requireFrameElement()
    const requestId = this.loadRequestId
    if (options.time !== undefined || (element.readyState === 1 && !element.seeking)) {
      await this.seek(options.time ?? element.currentTime)
      this.checkLoadRequest(requestId)
    }
    this.frameSession ??= new AbortController()
    return captureVideoFrame(element, options, this.frameSession.signal)
  }

  private requireFrameElement(): HTMLVideoElement {
    this.requireLivePlayer()
    const element = this.getVideoElement()
    if (!element) throw new GVideoError('RENDER_ERROR', 'The active engine does not expose a video element')
    return element
  }

  private endFrameSession(): void {
    // AI modified: the next source may use a different element, including during fallback.
    this.frameSession?.abort()
    this.frameSession = undefined
  }

  /** Request inline or platform-default video presentation. */
  setPlaysInline(playsInline: boolean): void {
    this.engine.setPlaysInline(playsInline)
  }

  /** Whether inline video presentation is requested. */
  isPlaysInline(): boolean {
    return this.engine.isPlaysInline()
  }

  /** @returns The current playback position in seconds. */
  getCurrentTime(): number {
    return this.engine.getCurrentTime()
  }

  /** @returns The media duration in seconds, or `0` when it is not known. */
  getDuration(): number {
    return this.engine.getDuration()
  }

  /** @returns The current browser preload hint. */
  getPreload(): PreloadMode {
    return this.engine.getPreload()
  }

  /**
   * Changes the browser preload hint for current and future sources.
   *
   * @param preload Amount of media data the browser should preload.
   */
  setPreload(preload: PreloadMode): void {
    this.engine.setPreload(preload)
  }

  /** @returns Whether future calls to {@link load} should attempt playback automatically. */
  getAutoplay(): boolean {
    return this.shouldAutoplay
  }

  /**
   * Controls whether future loads attempt playback after becoming ready.
   *
   * @param shouldAutoplay `true` to make {@link load} call {@link play} after loading.
   */
  setAutoplay(shouldAutoplay: boolean): void {
    // AI modified: player-managed autoplay keeps browser policy failures observable through load().
    this.shouldAutoplay = shouldAutoplay
  }

  /** @returns Linear output volume between `0` and `1`. */
  getVolume(): number {
    return this.engine.getVolume()
  }

  /**
   * Sets linear output volume.
   *
   * @param volume Volume between `0` and `1`.
   * @throws {RangeError} When `volume` is not finite or is outside `0` through `1`.
   */
  setVolume(volume: number): void {
    if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
      throw new RangeError('Volume must be a finite number between 0 and 1')
    }
    this.engine.setVolume(volume)
  }

  /** @returns Whether audio output is muted. */
  isMuted(): boolean {
    return this.engine.isMuted()
  }

  /**
   * Enables or disables muted output.
   *
   * @param isMuted `true` to suppress audio output without changing volume.
   */
  setMuted(isMuted: boolean): void {
    this.engine.setMuted(isMuted)
  }

  /** @returns Whether playback restarts automatically after reaching the end. */
  isLooping(): boolean {
    return this.engine.isLooping()
  }

  /**
   * Enables or disables playback looping.
   *
   * @param isLooping `true` to restart playback after the source ends.
   */
  setLoop(isLooping: boolean): void {
    this.engine.setLoop(isLooping)
  }

  /** @returns The playback speed multiplier, where `1` is normal speed. */
  getPlaybackRate(): number {
    return this.engine.getPlaybackRate()
  }

  /**
   * Sets the playback speed multiplier.
   *
   * @param rate Finite multiplier greater than `0`.
   * @throws {RangeError} When `rate` is not finite or is not greater than `0`.
   */
  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new RangeError('Playback rate must be a finite number greater than 0')
    }
    this.engine.setPlaybackRate(rate)
  }

  /** @returns Whether pitch remains stable when playback speed changes. */
  getPreservesPitch(): boolean {
    return this.engine.getPreservesPitch()
  }

  /**
   * Controls pitch preservation during playback-rate changes.
   *
   * @param shouldPreservePitch `true` to preserve the original audio pitch.
   */
  setPreservesPitch(shouldPreservePitch: boolean): void {
    this.engine.setPreservesPitch(shouldPreservePitch)
  }

  /** @returns Whether the underlying media engine is currently paused. */
  isPaused(): boolean {
    return this.engine.isPaused()
  }

  /** @returns Whether playback has reached the end of the current source. */
  isEnded(): boolean {
    return this.engine.isEnded()
  }

  /** @returns Whether a seek operation is currently in progress. */
  isSeeking(): boolean {
    return this.engine.isSeeking()
  }

  /** @returns Buffered media ranges in seconds. */
  getBufferedRanges(): readonly TimeRange[] {
    return this.engine.getBufferedRanges()
  }

  /** @returns Media ranges that can currently be sought without failing. */
  getSeekableRanges(): readonly TimeRange[] {
    return this.engine.getSeekableRanges()
  }

  /** @returns Media ranges played during the current source lifecycle. */
  getPlayedRanges(): readonly TimeRange[] {
    return this.engine.getPlayedRanges()
  }

  /**
   * Checks browser support for a video MIME type.
   *
   * @param mimeType MIME type with optional codec parameters.
   * @returns `''`, `'maybe'`, or `'probably'` using HTML media capability semantics.
   */
  canPlayType(mimeType: string): VideoFormatSupport {
    return this.engine.canPlayType(mimeType)
  }

  /** @returns Active adaptive playback implementation details, when an adaptive source is loaded. */
  getActiveAdaptivePlayback(): AdaptivePlaybackInfo | undefined {
    return this.engine.getActiveAdaptivePlayback?.()
  }

  /** @returns Variants discovered for the active adaptive source. */
  getAdaptiveVariants(): readonly AdaptiveVariant[] {
    return this.engine.getAdaptiveVariants?.() ?? []
  }

  /** @returns `'auto'` for automatic ABR or the selected variant identifier. */
  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    return this.engine.getAdaptiveQualitySelection?.() ?? 'auto'
  }

  /**
   * Selects automatic adaptive quality or a specific variant identifier.
   *
   * @param variantId `'auto'` for automatic ABR or a variant identifier from {@link getAdaptiveVariants}.
   */
  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    if (!this.engine.setAdaptiveQuality) {
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Adaptive quality selection is unavailable for the active source')
    }

    await this.engine.setAdaptiveQuality(variantId)
  }

  /** Subscribe and return a function that removes the subscription. */
  on<Name extends keyof VideoPlayerEvents>(name: Name, listener: (payload: VideoPlayerEvents[Name]) => void): () => void {
    return this.events.on(name, listener)
  }

  /** Subscribe to the next matching event. */
  once<Name extends keyof VideoPlayerEvents>(name: Name, listener: (payload: VideoPlayerEvents[Name]) => void): () => void {
    return this.events.once(name, listener)
  }

  /** Remove the specified event subscription. */
  off<Name extends keyof VideoPlayerEvents>(name: Name, listener: (payload: VideoPlayerEvents[Name]) => void): void {
    this.events.off(name, listener)
  }

  /** Remove every listener, optionally limited to a single event name. */
  removeAllListeners(name?: keyof VideoPlayerEvents): void {
    this.events.clear(name)
  }

  /** Permanently release this player's engine, source and listeners. */
  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.endFrameSession()
    this.loadRequestId++
    this.playbackIntent++
    for (const remove of this.removeEngineListeners) remove()
    this.removeEngineListeners.length = 0
    this.events.clear()
    this.mediaSession?.dispose()
    this.engine.dispose()
    this.source = undefined
    this.sourceCandidates = []
    this.playlist = []
    this.playlistIndex = -1
    this.posterElement = undefined
    this.metadataLoad = undefined
    this.playbackAttempt = undefined
    this.hasLoadedSource = false
    this.state = 'idle'
  }

  private beginMetadataLoad(startIndex = 0): Promise<void> {
    this.endFrameSession()
    const requestId = ++this.loadRequestId
    const sources = this.sourceCandidates
    this.hasLoadedSource = false
    this.playbackAttempt = undefined
    if (!sources[startIndex]) {
      const error = new GVideoError('SOURCE_UNAVAILABLE', 'Select a video source before loading')
      this.publishError(error)
      return Promise.reject(error)
    }
    // AI modified: register the shared load before publishing state so reentrant play() waits for it.
    const load = Promise.resolve().then(async () => {
      for (let index = startIndex; index < sources.length; index++) {
        this.checkLoadRequest(requestId)
        this.candidateIndex = index
        this.source = sources[index]
        try {
          await this.engine.load(sources[index])
          break
        } catch (cause) {
          this.checkLoadRequest(requestId)
          if (index === sources.length - 1 || (cause instanceof GVideoError && cause.code === 'LOAD_ABORTED')) throw cause
        }
      }
      this.checkLoadRequest(requestId)
      this.hasLoadedSource = true
      this.setState('ready')
      this.checkLoadRequest(requestId)
    }).catch((cause: unknown) => {
      this.checkLoadRequest(requestId)
      const error = cause instanceof GVideoError ? cause : new GVideoError('ENGINE_ERROR', 'Video load failed', cause)
      if (error.code === 'LOAD_ABORTED') this.setState('idle')
      else this.publishError(error)
      throw error
    }).finally(() => {
      if (requestId === this.loadRequestId) this.metadataLoad = undefined
    })
    this.metadataLoad = load
    this.setState('loading')
    return load
  }

  private startPlayback(): Promise<void> {
    if (this.playbackAttempt) return this.playbackAttempt.completion
    const intent = this.playbackIntent
    const errorsBeforePlay = this.engineErrorCount
    const attempt: PlaybackAttempt = {
      // AI modified: register the play request before an engine can synchronously report a source failure.
      completion: Promise.resolve().then(async () => {
        if (this.playbackAttempt !== attempt) return attempt.recovery
        try {
          await this.engine.play()
        } catch (cause) {
          if (attempt.recovery) return attempt.recovery
          const error = cause instanceof GVideoError ? cause : new GVideoError('ENGINE_ERROR', 'Video playback failed', cause)
          if (intent === this.playbackIntent && errorsBeforePlay === this.engineErrorCount) this.publishError(error)
          throw error
        }
        await attempt.recovery
      }).finally(() => {
        if (this.playbackAttempt === attempt) this.playbackAttempt = undefined
      }),
    }
    this.playbackAttempt = attempt
    return attempt.completion
  }

  private checkSeekPosition(seconds: number): void {
    this.requireLivePlayer()
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Seek position must be finite and non-negative')
  }

  private requireLivePlayer(): void {
    if (this.isDisposed) throw new GVideoError('ENGINE_ERROR', 'The video player has been disposed')
  }

  private checkLoadRequest(requestId: number): void {
    if (requestId !== this.loadRequestId) throw new GVideoError('LOAD_ABORTED', 'The video load was superseded')
  }

  private listenToEngine<Name extends keyof VideoEngineEvents>(name: Name): void {
    this.removeEngineListeners.push(this.engine.on(name, (payload) => {
      const requestId = this.loadRequestId
      const intent = this.playbackIntent
      if (name === 'error') {
        this.endFrameSession()
        const wasLoaded = this.hasLoadedSource
        // AI modified: engines release failed sources; a user-initiated retry must reopen the media.
        this.hasLoadedSource = false
        this.engineErrorCount++
        // AI modified: load() owns candidate errors until all usable sources have been tried.
        if (!wasLoaded && this.metadataLoad) return
        if (wasLoaded && this.candidateIndex + 1 < this.sourceCandidates.length) {
          const pendingPlay = this.playbackAttempt
          const recovery = this.recoverSource(!!pendingPlay || this.state === 'playing' || this.state === 'buffering')
          if (pendingPlay) pendingPlay.recovery = recovery
          void recovery.catch(() => {})
          return
        }
      }
      if (name === 'loadstart' && this.poster !== undefined) this.getVideoElement()
      if (name === 'timeupdate' || name === 'seeked') this.lastPosition = this.engine.getCurrentTime()
      if (name === 'timeupdate' || name === 'seeked' || name === 'durationchange' || name === 'ratechange') this.mediaSession?.updatePosition()
      const state = playbackStates[name]
      if (state) this.setState(state)
      if (requestId === this.loadRequestId) this.events.emit(name, payload as VideoPlayerEvents[Name])
      if (name === 'ended' && requestId === this.loadRequestId && intent === this.playbackIntent && !this.isLooping() && this.state === 'ended') {
        void this.next({ autoplay: true }).catch(() => {})
      }
    }))
  }

  private async recoverSource(shouldPlay: boolean): Promise<void> {
    const position = this.lastPosition
    const intent = this.playbackIntent
    await this.beginMetadataLoad(this.candidateIndex + 1)
    if (intent !== this.playbackIntent) return
    // Restore an available VOD position; live fallbacks start at their own live edge.
    if (position > 0 && Number.isFinite(this.getDuration()) && this.getSeekableRanges().some(range => range.start <= position && position <= range.end)) {
      try { await this.seek(position) } catch { /* Continue from the replacement's available position. */ }
    }
    if (shouldPlay && intent === this.playbackIntent) await this.startPlayback()
  }

  private publishError(error: GVideoError): void {
    this.setState('error')
    this.events.emit('error', error)
  }

  private setState(state: PlaybackState): void {
    if (state === this.state) return
    this.state = state
    this.mediaSession?.setState(state)
    this.events.emit('statechange', state)
  }
}
