import type { VideoSource } from '../source/video-source'
import type { VideoEngine, VideoEngineEvents } from './video-engine'
import type { PreloadMode, TimeRange, VideoFormatSupport, VideoMetadata } from './video-engine-types'
import { mediaSeekTarget, mediaTimeRanges, reachedMediaTime, releaseResources } from '@guoxk/media-core'
import { GVideoError } from '../errors/errors'
import { EventEmitter } from '../events/event-emitter'
import { needsFramePresentation, waitForFramePresentation } from '../rendering/frame-presentation'
import { isDetachedError, mediaElementError, rememberDetachedError } from './media-element-errors'

interface ActiveSourceSession {
  source: VideoSource
  opening: Promise<void>
  hasStartedOpening: boolean
  resolveMetadata: () => void
  rejectMetadata: (error: GVideoError) => void
  listeners: AbortController
}

// AI modified: a reopened source must finish releasing its previous handle even when an adapter changes engines.
const sourceLeases = new WeakMap<VideoSource, { releasing?: Promise<void> }>()

/** Browser-native playback and video-frame access through an HTMLVideoElement. */
export class MediaElementVideoEngine implements VideoEngine {
  private readonly element: HTMLVideoElement
  protected readonly events = new EventEmitter<VideoEngineEvents>()
  private readonly settingsListeners = new AbortController()
  private session?: ActiveSourceSession
  private seekRequest?: AbortController
  private shouldSuppressPause = false
  private preload: PreloadMode = 'metadata'
  private isDisposed = false
  private readonly cleanup: Array<() => void> = []

  constructor(element?: HTMLVideoElement) {
    if (!element && typeof document === 'undefined') {
      throw new GVideoError('ENGINE_ERROR', 'A browser document or a video element is required')
    }
    this.element = element ?? document.createElement('video')
    this.element.controls = false
    this.element.playsInline = true
    this.element.muted = true
    this.element.autoplay = false
    this.element.preload = this.preload

    const options = { signal: this.settingsListeners.signal }
    this.element.addEventListener('volumechange', () => {
      this.events.emit('volumechange', { volume: this.getVolume(), isMuted: this.isMuted() })
    }, options)
    this.element.addEventListener('ratechange', () => {
      this.events.emit('ratechange', { playbackRate: this.getPlaybackRate() })
    }, options)
  }

  /** Resolves at loadedmetadata. Replacing or unloading the source cancels this promise immediately. */
  async load(source: VideoSource): Promise<void> {
    if (this.isDisposed) throw new GVideoError('ENGINE_ERROR', 'The video engine has been disposed')
    this.unload()
    const lease = sourceLeases.get(source)
    if (lease && !lease.releasing) throw new GVideoError('SOURCE_UNAVAILABLE', 'The video source already has an active session')
    const previousRelease = lease?.releasing
    sourceLeases.set(source, {})
    return new Promise<void>((resolve, reject) => {
      const session: ActiveSourceSession = {
        source,
        opening: Promise.resolve(),
        hasStartedOpening: false,
        resolveMetadata: resolve,
        rejectMetadata: reject,
        listeners: new AbortController(),
      }
      this.session = session
      // AI modified: reserve the session before invoking user-provided source hooks, which may call load again.
      session.opening = Promise.resolve().then(async () => {
        if (previousRelease) await previousRelease
        if (this.session !== session) return
        session.hasStartedOpening = true
        const handle = await source.open()
        if (this.session !== session) return
        if (!handle.url.trim()) throw new GVideoError('SOURCE_UNAVAILABLE', 'The video source returned an empty URL')

        this.listenToSource(session)
        this.element.crossOrigin = handle.crossOrigin ?? null
        // Explicit load promises metadata even when passive preloading is disabled.
        this.element.preload = this.preload === 'none' ? 'metadata' : this.preload
        // AI modified: adaptive engines share the same source ownership, cancellation and metadata wait.
        await this.attachSourceUrl(handle.url, session.listeners.signal)
      })
      void session.opening.catch((cause: unknown) => {
        if (this.session !== session) return
        const error = cause instanceof GVideoError ? cause : new GVideoError('SOURCE_UNAVAILABLE', 'Could not open the video source', cause)
        this.failSession(error)
      })
    })
  }

  unload(): void {
    this.endSource(new GVideoError('LOAD_ABORTED', 'The video load was cancelled'))
  }

  private endSource(error: GVideoError): void {
    this.cancelSeek()
    const session = this.session
    this.session = undefined
    this.shouldSuppressPause = false
    if (session) {
      rememberDetachedError(this.element)
      session.listeners.abort()
      session.rejectMetadata(error)
      // A cancelled asynchronous open may still allocate a URL. Close it only after it settles.
      const close = async (): Promise<void> => {
        if (session.hasStartedOpening) await session.source.close()
      }
      const releasing = session.opening.then(close, close).catch((cause: unknown) => {
        // A failed release belongs to the old source and must not change the state of its successor.
        if (!this.session && !this.isDisposed) this.events.emit('error', new GVideoError('ENGINE_ERROR', 'Could not release the video source', cause))
      })
      sourceLeases.set(session.source, { releasing })
      void releasing.then(() => {
        if (sourceLeases.get(session.source)?.releasing === releasing) sourceLeases.delete(session.source)
      })
    }
    this.detachSourceUrl()
    this.element.preload = this.preload
  }

  protected attachSourceUrl(url: string, signal: AbortSignal): void | Promise<void> {
    if (signal.aborted) return
    this.element.src = url
    this.element.load()
  }

  protected detachSourceUrl(): void {
    if (this.element.src) {
      this.element.pause()
      this.element.removeAttribute('src')
      this.element.load()
    }
  }

  protected failSession(error: GVideoError): void {
    this.seekRequest?.abort(error)
    // AI modified: preserve the fatal media error even if vendor cleanup needs a later retry.
    try { this.endSource(error) } catch { /* Retried on the next unload or disposal. */ }
    this.events.emit('error', error)
  }

  async play(): Promise<void> {
    if (this.isDisposed) throw new GVideoError('ENGINE_ERROR', 'The video engine has been disposed')
    // An empty element can leave the native play promise pending until an unrelated future load.
    if (!this.element.src && !this.element.currentSrc && !this.element.srcObject) {
      throw new GVideoError('SOURCE_UNAVAILABLE', 'Load a video source before playing')
    }
    try {
      await this.element.play()
    }
    catch (cause) {
      if (cause instanceof DOMException && cause.name === 'NotAllowedError') {
        throw new GVideoError('PLAYBACK_BLOCKED', 'Browser policy blocked video playback', cause)
      }
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        throw new GVideoError('LOAD_ABORTED', 'Video playback was interrupted', cause)
      }
      if (cause instanceof DOMException && cause.name === 'NotSupportedError') {
        throw new GVideoError('UNSUPPORTED_FORMAT', 'The video format is unsupported', cause)
      }
      throw new GVideoError('ENGINE_ERROR', 'Video playback failed', cause)
    }
  }

  pause(): void {
    this.element.pause()
  }

  stop(): void {
    this.cancelSeek()
    if (!this.element.paused) this.shouldSuppressPause = true
    this.element.pause()
    if (this.element.readyState > 0) this.element.currentTime = 0
  }

  seek(seconds: number): Promise<void> {
    return this.seekTo(seconds, false)
  }

  fastSeek(seconds: number): Promise<void> {
    return this.seekTo(seconds, true)
  }

  private cancelSeek(): void {
    this.seekRequest?.abort(new GVideoError('SEEK_ABORTED', 'The video seek was superseded or unloaded'))
    this.seekRequest = undefined
  }

  private async seekTo(seconds: number, shouldFastSeek: boolean): Promise<void> {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Seek time must be finite and non-negative')
    if (this.element.readyState === 0) throw new GVideoError('SOURCE_UNAVAILABLE', 'Load video metadata before seeking')
    this.cancelSeek()
    const target = mediaSeekTarget(this.element, seconds)
    // AI modified: metadata alone at time zero does not guarantee a decoded frame for capture.
    const isAtTarget = target === this.element.currentTime && !this.element.seeking && this.element.readyState >= 2
    const request = new AbortController()
    this.seekRequest = request
    try {
      if (!isAtTarget) await new Promise<void>((resolve, reject) => {
        const options = { signal: request.signal }
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true })
        const canSeekToKeyframe = shouldFastSeek && typeof this.element.fastSeek === 'function'
        const finish = (): void => {
          // Ignore a queued seeked event while the latest seek is still pending.
          if (this.element.seeking) return
          // AI modified: a non-seekable HTTP stream can emit seeked after silently snapping back to zero.
          if (canSeekToKeyframe || reachedMediaTime(this.element.currentTime, target)) resolve()
          else reject(new GVideoError('SOURCE_UNAVAILABLE', `The video could not reach the requested position of ${target} seconds`))
        }
        this.element.addEventListener('seeked', finish, options)
        this.element.addEventListener('error', () => {
          if (!isDetachedError(this.element)) reject(mediaElementError(this.element))
        }, options)
        if (canSeekToKeyframe) this.element.fastSeek(target)
        else this.element.currentTime = target
        finish()
      })
      // AI modified: Chromium can fire seeked while the previous paused frame is still drawable.
      if (!shouldFastSeek && this.element.paused && !this.element.ownerDocument?.hidden && needsFramePresentation(this.element, !isAtTarget)) {
        await waitForFramePresentation(this.element, 'seek', request.signal)
      }
    }
    catch (cause) {
      if (cause instanceof GVideoError) throw cause
      throw new GVideoError('ENGINE_ERROR', 'Could not seek the video', cause)
    }
    finally {
      request.abort()
      if (this.seekRequest === request) this.seekRequest = undefined
    }
  }

  setPreload(preload: PreloadMode): void {
    this.preload = preload
    this.element.preload = this.session && this.element.readyState === 0 && preload === 'none' ? 'metadata' : preload
  }

  getPreload(): PreloadMode {
    return this.preload
  }

  setAutoplay(shouldAutoplay: boolean): void {
    this.element.autoplay = shouldAutoplay
  }

  getAutoplay(): boolean {
    return this.element.autoplay
  }

  setVolume(volume: number): void {
    this.element.volume = volume
  }

  getVolume(): number {
    return this.element.volume
  }

  setMuted(isMuted: boolean): void {
    this.element.muted = isMuted
  }

  isMuted(): boolean {
    return this.element.muted
  }

  setLoop(isLooping: boolean): void {
    this.element.loop = isLooping
  }

  isLooping(): boolean {
    return this.element.loop
  }

  setPlaybackRate(playbackRate: number): void {
    // Native load() resets playbackRate to the element default.
    this.element.defaultPlaybackRate = playbackRate
    this.element.playbackRate = playbackRate
  }

  getPlaybackRate(): number {
    return this.element.playbackRate
  }

  setPreservesPitch(shouldPreservePitch: boolean): void {
    this.element.preservesPitch = shouldPreservePitch
  }

  getPreservesPitch(): boolean {
    return this.element.preservesPitch
  }

  setPlaysInline(shouldPlayInline: boolean): void {
    this.element.playsInline = shouldPlayInline
  }

  isPlaysInline(): boolean {
    return this.element.playsInline
  }

  getCurrentTime(): number {
    return this.element.currentTime
  }

  getReadyState(): number {
    return this.element.readyState
  }

  getVideoWidth(): number {
    return this.element.videoWidth
  }

  getVideoHeight(): number {
    return this.element.videoHeight
  }

  isPaused(): boolean {
    return this.element.paused
  }

  isEnded(): boolean {
    return this.element.ended
  }

  isSeeking(): boolean {
    return this.element.seeking
  }

  getBufferedRanges(): readonly TimeRange[] {
    return mediaTimeRanges(this.element.buffered)
  }

  getPlayedRanges(): readonly TimeRange[] {
    return mediaTimeRanges(this.element.played)
  }

  getSeekableRanges(): readonly TimeRange[] {
    return mediaTimeRanges(this.element.seekable)
  }

  getVideoElement(): HTMLVideoElement {
    return this.element
  }

  getMetadata(): VideoMetadata {
    return { duration: this.getDuration(), width: this.getVideoWidth(), height: this.getVideoHeight(), readyState: this.getReadyState() }
  }

  getDuration(): number {
    return Number.isNaN(this.element.duration) ? 0 : this.element.duration
  }

  canPlayType(mimeType: string): VideoFormatSupport {
    return this.element.canPlayType(mimeType)
  }

  on<Name extends keyof VideoEngineEvents>(name: Name, listener: (payload: VideoEngineEvents[Name]) => void): () => void {
    return this.events.on(name, listener)
  }

  dispose(): void {
    if (!this.isDisposed) {
      this.isDisposed = true
      this.events.clear()
      this.cleanup.push(() => this.settingsListeners.abort(), () => this.unload())
    }
    releaseResources(this.cleanup)
  }

  private listenToSource(session: ActiveSourceSession): void {
    const options = { signal: session.listeners.signal }
    for (const name of ['loadstart', 'loadeddata', 'canplay', 'play', 'playing', 'waiting', 'ended'] as const) {
      this.element.addEventListener(name, () => this.events.emit(name, undefined), options)
    }
    this.element.addEventListener('pause', () => {
      if (!this.shouldSuppressPause) this.events.emit('pause', undefined)
      this.shouldSuppressPause = false
    }, options)
    this.element.addEventListener('loadedmetadata', () => {
      this.element.preload = this.preload
      session.resolveMetadata()
      this.events.emit('loadedmetadata', this.getMetadata())
    }, options)
    this.element.addEventListener('resize', () => {
      this.events.emit('resize', { width: this.getVideoWidth(), height: this.getVideoHeight() })
    }, options)
    this.element.addEventListener('durationchange', () => this.events.emit('durationchange', { duration: this.getDuration() }), options)
    this.element.addEventListener('progress', () => this.events.emit('bufferupdate', { ranges: this.getBufferedRanges() }), options)
    for (const name of ['timeupdate', 'seeked', 'seeking'] as const) {
      this.element.addEventListener(name, () => this.events.emit(name, { currentTime: this.getCurrentTime(), duration: this.getDuration() }), options)
    }
    this.element.addEventListener('error', () => {
      if (!isDetachedError(this.element)) this.failSession(mediaElementError(this.element))
    }, options)
  }
}
