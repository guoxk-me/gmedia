import type { AdaptivePlaybackInfo, AdaptiveQualitySelection, AdaptiveVariant } from '../adapters/adaptive-video-types'
import type { VideoEngine, VideoEngineEvents } from '../engine/video-engine'
import type { PreloadMode, TimeRange, VideoFormatSupport, VideoMetadata } from '../engine/video-engine-types'
import type { VideoFrameDrawOptions, VideoFrameDrawResult } from '../rendering/video-frame-renderer'
import { captureVideoFrame, type FrameCaptureOptions } from '../rendering/frame-capture'
import { observeVideoFrames, type FrameObserverOptions, type VideoFrameObservation } from '../rendering/frame-observer'
import type { VideoSource, VideoSourceInput } from '../source/video-source'
import type { VideoPlayerEvents } from './video-player-events'
import type { PlaybackDiagnostics, PlaybackState, VideoPlayerOptions, VideoPlaylistTrack } from './video-player-options'
import { canTryFallback, createEngineOperationGate, type EngineOperationGate, observeEngineOperation, PlaybackMetrics, PlaybackObservers, releaseResources, restorePlaybackPosition } from '@guoxk/media-core'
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

type OperationKind = 'load' | 'seek' | 'quality'

interface SourceOperation {
  gate: EngineOperationGate
  terminalError?: GVideoError
}

interface EnginePlayback {
  interruption?: 'pause' | 'stop'
}

interface MetadataLoad {
  completion: Promise<void>
  terminalError?: GVideoError
}

// AI modified: URL descriptions and artwork belong to the queue, but openable resources retain their identity.
function snapshotPlaylist(tracks: readonly VideoPlaylistTrack[]): VideoPlaylistTrack[] {
  const retainSource = (source: VideoSourceInput) => typeof source === 'string' || 'open' in source ? source : { ...source }
  return tracks.map(track => ({
    ...track,
    source: retainSource(track.source),
    fallbackSources: track.fallbackSources?.map(retainSource),
    metadata: track.metadata && {
      ...track.metadata,
      artwork: track.metadata.artwork?.map(image => ({ ...image })),
    },
  }))
}

/** Loads, plays and observes one video source at a time. */
export class VideoPlayer {
  private readonly engine: VideoEngine
  private readonly events = new EventEmitter<VideoPlayerEvents>()
  private readonly engineCleanup: Array<() => void> = []
  private source?: VideoSource
  private sourceCandidates: VideoSource[] = []
  private candidateIndex = 0
  private playlist: readonly VideoPlaylistTrack[] = []
  private playlistIndex = -1
  private diagnostics?: PlaybackMetrics
  private lastPosition = 0
  private positionIntent = 0
  private poster?: string
  private posterElement?: HTMLVideoElement
  private frameSession?: AbortController
  private mediaSession?: BrowserMediaSession
  private state: PlaybackState = 'idle'
  // AI modified: fallback changes the engine request but stays within the same public selection.
  private selection: { terminalError?: GVideoError } = {}
  private loadRequestId = 0
  private wantsPlayback = false
  private playbackIntent = 0
  private readonly operations = new Map<OperationKind, SourceOperation>()
  private metadataLoad?: MetadataLoad
  // AI modified: releasing one owner detaches every unresolved play, including earlier fallback candidates.
  private readonly playbackObservers = new PlaybackObservers()
  private playbackAttempt?: EngineOperationGate
  private enginePlayback?: EnginePlayback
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
      this.isDisposed = true
      if (!engine) this.engineCleanup.push(() => this.engine.dispose())
      try { releaseResources(this.engineCleanup) } catch { /* Preserve the initialization error. */ }
      throw cause
    }
  }

  /** Current public lifecycle state. */
  getState(): PlaybackState {
    return this.state
  }

  /** Read immutable local timings for the current load, or undefined before loading or after source replacement. */
  getPlaybackDiagnostics(): PlaybackDiagnostics | undefined {
    return this.diagnostics?.snapshot()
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
    this.playlist = snapshotPlaylist(tracks)
    this.playlistIndex = tracks.length ? index : -1
    const track = this.playlist[index]
    this.selectSources(track?.source, track?.fallbackSources)
  }

  /** Independent queue snapshot. Custom sources retain their open/close lifecycle. */
  getPlaylist(): readonly VideoPlaylistTrack[] {
    return snapshotPlaylist(this.playlist)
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
    // AI modified: idle listeners may replace the selection or cancel autoplay before load starts.
    const { requestId, intent } = this.selectSources(track.source, track.fallbackSources)
    this.checkLoadRequest(requestId)
    await this.loadSelection(shouldPlay, intent)
    return true
  }

  private selectSources(primary?: VideoSourceInput, fallbacks: readonly VideoSourceInput[] = []) {
    // AI modified: reloads always start at the primary URL, while getSource exposes the active candidate.
    this.sourceCandidates = primary === undefined ? [] : [primary, ...fallbacks].map(source =>
      typeof source === 'string' || !('open' in source) ? new HttpVideoSource(source) : source)
    this.candidateIndex = 0
    this.source = this.sourceCandidates[0]
    this.mediaSession?.setMetadata(this.playlist[this.playlistIndex]?.metadata)
    return this.releaseSource()
  }

  /** Release current media resources and retain the selected source for a later load. */
  unload(): void {
    this.releaseSource()
  }

  private releaseSource() {
    this.diagnostics = undefined
    this.endFrameSession()
    const requestId = ++this.loadRequestId
    const intent = ++this.playbackIntent
    this.cancelSourceOperations()
    this.hasLoadedSource = false
    this.lastPosition = 0
    try {
      this.engine.unload()
    } finally {
      // AI modified: even a failed teardown commits the new selection, unless another command replaced it.
      if (requestId === this.loadRequestId) this.setState('idle')
    }
    return { requestId, intent }
  }

  /** Reload the configured source, wait for metadata, then attempt enabled autoplay. */
  async load(): Promise<void> {
    this.requireLivePlayer()
    await this.loadSelection(this.shouldAutoplay, ++this.playbackIntent)
  }

  private async loadSelection(shouldPlay: boolean, intent: number, isPlayRequest = false): Promise<void> {
    // AI modified: a play requested from ready joins the pending load, including a fallback started before autoplay.
    const loading = (isPlayRequest && this.metadataLoad) ? this.metadataLoad.completion : this.beginMetadataLoad()
    const selection = this.selection
    await loading
    while (selection === this.selection && this.metadataLoad) await this.metadataLoad.completion
    if (selection.terminalError) throw selection.terminalError
    if (selection !== this.selection) throw new GVideoError('LOAD_ABORTED', 'The video selection was superseded')
    if (shouldPlay && intent === this.playbackIntent) await this.startPlayback()
    // A superseded load cannot inherit the silent cancellation of an already started play().
    if (!isPlayRequest && selection !== this.selection) throw new GVideoError('LOAD_ABORTED', 'The video selection was superseded')
  }

  /** Play the current source, loading metadata first if necessary. */
  async play(): Promise<void> {
    this.requireLivePlayer()
    if (this.metadataLoad || !this.hasLoadedSource) await this.loadSelection(true, this.playbackIntent, true)
    else await this.startPlayback()
  }

  /** Pause at the current position, including a pending autoplay request. */
  pause(): void {
    this.playbackIntent++
    this.wantsPlayback = false
    this.diagnostics?.recordState('paused')
    this.finishPlayback('pause')
    this.engine.pause()
  }

  /** Return a loaded video to its start or cancel an unfinished load. */
  stop(): void {
    if (!this.hasLoadedSource) {
      this.unload()
      return
    }
    const intent = ++this.playbackIntent
    const requestId = this.loadRequestId
    this.wantsPlayback = false
    this.positionIntent++
    this.finishPlayback('stop')
    this.interruptOperation('seek', new GVideoError('SEEK_ABORTED', 'The video seek was stopped'))
    this.engine.stop()
    // AI modified: synchronous stop callbacks can switch sources or report a fatal engine error.
    if (requestId !== this.loadRequestId || intent !== this.playbackIntent || !this.hasLoadedSource) return
    // AI modified: a failure before the queued seeked event must recover at the stopped position.
    this.lastPosition = 0
    this.setState('ready')
  }

  /** Wait until an exact seek to a non-negative number of seconds completes. */
  async seek(seconds: number): Promise<void> {
    this.checkSeekPosition(seconds)
    this.positionIntent++
    await this.runOperation('seek', () => this.engine.seek(seconds))
  }

  /** Prefer the browser's faster approximate seek when available. */
  async fastSeek(seconds: number): Promise<void> {
    this.checkSeekPosition(seconds)
    this.positionIntent++
    await this.runOperation('seek', () => this.engine.fastSeek(seconds))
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

  /** @returns `'auto'` for automatic ABR or the selected ID from the current source. */
  getAdaptiveQualitySelection(): AdaptiveQualitySelection {
    return this.engine.getAdaptiveQualitySelection?.() ?? 'auto'
  }

  /**
   * Selects automatic adaptive quality or a specific variant identifier.
   *
   * @param variantId `'auto'` for automatic ABR or a variant identifier from {@link getAdaptiveVariants}.
   */
  async setAdaptiveQuality(variantId: AdaptiveQualitySelection): Promise<void> {
    this.requireLivePlayer()
    const select = this.engine.setAdaptiveQuality
    if (!select) {
      throw new GVideoError('PROTOCOL_UNSUPPORTED', 'Adaptive quality selection is unavailable for the active source')
    }

    await this.runOperation('quality', () => select.call(this.engine, variantId))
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
    // AI modified: invalidate playback first, then retry only failed listener, engine or system cleanup.
    if (!this.isDisposed) {
      this.diagnostics?.recordState('idle')
      this.isDisposed = true
      this.playbackObservers.clear()
      this.cancelSourceOperations()
      this.endFrameSession()
      this.loadRequestId++
      this.playbackIntent++
      this.events.clear()
      this.source = undefined
      this.sourceCandidates = []
      this.playlist = []
      this.playlistIndex = -1
      this.posterElement = undefined
      this.hasLoadedSource = false
      this.state = 'idle'
      this.engineCleanup.push(() => this.engine.dispose())
      const session = this.mediaSession
      this.mediaSession = undefined
      if (session) this.engineCleanup.push(() => session.dispose())
    }
    releaseResources(this.engineCleanup)
  }

  private beginMetadataLoad(startIndex = 0): Promise<void> {
    this.endFrameSession()
    const requestId = ++this.loadRequestId
    // AI modified: automatic recovery continues the original timings and fallback history.
    if (startIndex === 0) this.diagnostics = new PlaybackMetrics()
    const sources = this.sourceCandidates
    const position = this.lastPosition
    const positionIntent = this.positionIntent
    this.hasLoadedSource = false
    this.enginePlayback = undefined
    // AI modified: a backup inherits the pending play request, but never the failed engine operations.
    if (startIndex === 0) this.cancelSourceOperations()
    else this.cancelEngineOperations()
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
          // AI modified: a fatal event can arrive between the engine resolution and the ready transition.
          if (pending.terminalError) throw pending.terminalError
          await this.runOperation('load', () => this.engine.load(sources[index]))
          this.checkLoadRequest(requestId)
          if (pending.terminalError) throw pending.terminalError
          // AI modified: callers joining recovery wait for the saved position before they can start playback.
          if (startIndex > 0) {
            await restorePlaybackPosition(
              this,
              position,
              () => !pending.terminalError && requestId === this.loadRequestId && positionIntent === this.positionIntent,
              seconds => this.runOperation('seek', () => this.engine.seek(seconds)),
            )
            this.checkLoadRequest(requestId)
            if (pending.terminalError) throw pending.terminalError
          }
          this.hasLoadedSource = true
          this.setState('ready')
          this.checkLoadRequest(requestId)
          // A ready observer can synchronously report a fatal error or select a replacement.
          if (pending.terminalError) throw pending.terminalError
          this.metadataLoad = undefined
          return
        } catch (cause) {
          this.checkLoadRequest(requestId)
          if (index === sources.length - 1 || (cause instanceof GVideoError && !canTryFallback(cause.code))) throw cause
          // AI modified: seek and quality requests belong to the failed candidate, not its replacement.
          this.hasLoadedSource = false
          this.diagnostics?.recordFallback(cause instanceof GVideoError ? cause.code : 'ENGINE_ERROR')
          pending.terminalError = undefined
          this.cancelEngineOperations()
          this.setState('loading')
        }
      }
    }).catch((cause: unknown) => {
      this.checkLoadRequest(requestId)
      const error = cause instanceof GVideoError ? cause : new GVideoError('ENGINE_ERROR', 'Video load failed', cause)
      // AI modified: a retry from the error listener must not join this failed load.
      this.metadataLoad = undefined
      this.rejectPlayback(error)
      this.interruptOperation('seek', error)
      this.interruptOperation('quality', error)
      if (error.code === 'LOAD_ABORTED') this.setState('idle')
      else this.publishError(error)
      throw error
    })
    const pending: MetadataLoad = { completion: load }
    this.metadataLoad = pending
    this.setState('loading')
    return load
  }

  private async runOperation(kind: OperationKind, start: () => Promise<void>): Promise<void> {
    if (this.operations.has(kind)) {
      const code = kind === 'seek' ? 'SEEK_ABORTED' : 'LOAD_ABORTED'
      this.interruptOperation(kind, new GVideoError(code, `The video ${kind} request was superseded`))
    }
    const operation: SourceOperation = { gate: createEngineOperationGate() }
    this.operations.set(kind, operation)
    observeEngineOperation(start, operation.gate)
    try {
      await operation.gate.completion
      // AI modified: a lifecycle change may follow engine success before its continuation runs.
      if (operation.terminalError) throw operation.terminalError
    } finally {
      if (this.operations.get(kind) === operation) this.operations.delete(kind)
    }
  }

  private interruptOperation(kind: OperationKind, error: GVideoError): void {
    const operation = this.operations.get(kind)
    if (!operation) return
    operation.terminalError ??= error
    operation.gate.reject(operation.terminalError)
  }

  private cancelSourceOperations(): void {
    this.selection = {}
    this.lastPosition = 0
    this.wantsPlayback = false
    this.metadataLoad = undefined
    this.finishPlayback()
    this.cancelEngineOperations()
  }

  private cancelEngineOperations(): void {
    for (const kind of this.operations.keys()) {
      // AI modified: preserve the existing load and frame-capture cancellation codes on disposal.
      if (this.isDisposed && kind === 'seek') {
        this.interruptOperation(kind, new GVideoError('SEEK_ABORTED', 'The video seek was cancelled by disposal'))
      } else if (this.isDisposed && kind === 'quality') {
        this.interruptOperation(kind, new GVideoError('ENGINE_ERROR', 'The video player has been disposed'))
      } else {
        this.interruptOperation(kind, new GVideoError('LOAD_ABORTED', 'The video source was superseded'))
      }
    }
  }

  private finishPlayback(command?: 'pause' | 'stop'): void {
    if (command && this.enginePlayback) this.enginePlayback.interruption = command
    else this.enginePlayback = undefined
    this.playbackAttempt?.resolve()
    this.playbackAttempt = undefined
  }

  private rejectPlayback(error: GVideoError): void {
    this.wantsPlayback = false
    this.enginePlayback = undefined
    this.playbackAttempt?.reject(error)
    this.playbackAttempt = undefined
  }

  private startPlayback(): Promise<void> {
    this.wantsPlayback = true
    if (this.playbackAttempt) return this.playbackAttempt.completion
    this.enginePlayback = undefined
    const attempt = createEngineOperationGate()
    this.playbackAttempt = attempt
    void this.playEngine(attempt)
    return attempt.completion
  }

  private async playEngine(attempt: EngineOperationGate): Promise<void> {
    const requestId = this.loadRequestId
    await Promise.resolve()
    if (this.playbackAttempt !== attempt || requestId !== this.loadRequestId) return
    const playback: EnginePlayback = {}
    this.enginePlayback = playback
    this.playbackObservers.observe(
      () => this.engine.play(),
      () => {
        if (this.enginePlayback !== playback) return
        try {
          if (playback.interruption) {
            // A custom engine can start after pause or stop has already returned.
            if (!this.engine.isPaused()) this.engine[playback.interruption]()
          } else if (this.playbackAttempt === attempt) {
            this.finishPlayback()
          }
        } finally {
          if (this.enginePlayback === playback) this.enginePlayback = undefined
        }
      },
      (cause) => {
        if (this.enginePlayback === playback) this.enginePlayback = undefined
        if (this.playbackAttempt !== attempt || requestId !== this.loadRequestId) return
        const error = cause instanceof GVideoError ? cause : new GVideoError('ENGINE_ERROR', 'Video playback failed', cause)
        this.rejectPlayback(error)
        this.publishError(error)
      },
    )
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
    this.engineCleanup.push(this.engine.on(name, (payload) => {
      if (this.isDisposed) return
      const requestId = this.loadRequestId
      const intent = this.playbackIntent
      // AI modified: ignore late playback notifications before they can take system controls.
      const interruption = this.enginePlayback?.interruption
      if (interruption && (name === 'play' || name === 'playing' || name === 'waiting')) {
        if (name === 'playing' && !this.engine.isPaused()) this.engine[interruption]()
        return
      }
      // AI modified: queued native events must agree with the active element, including browser controls.
      if (name === 'playing' || name === 'waiting' || name === 'pause') {
        if (!this.hasLoadedSource || this.engine.isEnded() || this.engine.isPaused() !== (name === 'pause')) return
      }
      if (name === 'ended' && (!this.hasLoadedSource || !this.engine.isEnded())) return
      if (name === 'error') {
        this.endFrameSession()
        const wasLoaded = this.hasLoadedSource
        // AI modified: engines release failed sources; a user-initiated retry must reopen the media.
        this.hasLoadedSource = false
        const error = payload as VideoEngineEvents['error']
        // AI modified: some engines report failures only by event. Let load() try the remaining candidates.
        if (this.metadataLoad) {
          this.metadataLoad.terminalError ??= error
          this.interruptOperation('load', error)
          if (!this.operations.has('load')) this.interruptOperation('seek', error)
          return
        }
        if (wasLoaded && canTryFallback(error.code) && this.candidateIndex + 1 < this.sourceCandidates.length) {
          // AI modified: pause takes effect before its native event and play can resolve before playing.
          this.diagnostics?.recordFallback(error.code)
          void this.recoverSource(this.wantsPlayback).catch(() => {})
          return
        }
        this.diagnostics?.recordError(error.code)
        this.selection.terminalError ??= error
        this.interruptOperation('seek', error)
        this.interruptOperation('quality', error)
        this.rejectPlayback(error)
      }
      if (name === 'loadeddata' && (this.metadataLoad || this.hasLoadedSource)) this.diagnostics?.recordFrame()
      if (name === 'seeking') this.diagnostics?.recordState('seeking')
      if (name === 'loadstart' && this.poster !== undefined) this.getVideoElement()
      if (this.hasLoadedSource && (name === 'timeupdate' || name === 'seeked')) this.lastPosition = (payload as VideoEngineEvents['timeupdate']).currentTime
      if (name === 'timeupdate' || name === 'seeked' || name === 'durationchange' || name === 'ratechange') this.mediaSession?.updatePosition()
      // AI modified: a pending play request or a stale playing event cannot take the system keys.
      if (name === 'pause' || name === 'ended') this.wantsPlayback = false
      if (name === 'playing') {
        this.wantsPlayback = true
        this.mediaSession?.activate()
      }
      const state = playbackStates[name]
      if (state) {
        this.setState(state)
        // AI modified: a state listener may have stopped or replaced playback before the paired event.
        if (this.state !== state || intent !== this.playbackIntent) return
      }
      if (requestId === this.loadRequestId) this.events.emit(name, payload as VideoPlayerEvents[Name])
      if (name === 'ended' && requestId === this.loadRequestId && intent === this.playbackIntent && !this.isLooping() && this.state === 'ended') {
        // AI modified: automatic navigation has no caller to surface a failed unload. Loads report their own errors.
        const playlist = this.playlist
        const nextIndex = this.playlistIndex + 1
        void this.next({ autoplay: true }).catch((cause: unknown) => {
          if (this.isDisposed || this.playlist !== playlist || this.playlistIndex !== nextIndex
            || this.loadRequestId !== requestId + 1 || this.state !== 'idle') return
          this.publishError(cause instanceof GVideoError ? cause : new GVideoError('ENGINE_ERROR', 'Video playlist continuation failed', cause))
        })
      }
    }))
  }

  private async recoverSource(shouldPlay: boolean): Promise<void> {
    const intent = this.playbackIntent
    const pending = this.playbackAttempt
    const recovery = this.beginMetadataLoad(this.candidateIndex + 1)
    const requestId = this.loadRequestId
    await recovery
    if (!shouldPlay || intent !== this.playbackIntent || requestId !== this.loadRequestId || !this.hasLoadedSource) return
    if (pending && this.playbackAttempt === pending) await this.playEngine(pending)
    else await this.startPlayback()
  }

  private publishError(error: GVideoError): void {
    const requestId = this.loadRequestId
    this.diagnostics?.recordError(error.code)
    this.setState('error')
    // AI modified: a state listener may already have selected a different video.
    if (requestId === this.loadRequestId && this.state === 'error') this.events.emit('error', error)
  }

  private setState(state: PlaybackState): void {
    // AI modified: playing can resume after a seek without a change to the public state.
    this.diagnostics?.recordState(state)
    if (state === this.state) return
    this.state = state
    this.mediaSession?.setState(state)
    this.events.emit('statechange', state)
  }
}
