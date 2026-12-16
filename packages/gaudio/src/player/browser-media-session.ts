import type { PlaybackState } from './audio-player-options'
import { MediaSessionRegistration } from '@guoxk/media-core'
import { GAudioError, reportHostError } from '../errors/errors'

const defaultSeekOffset = 10

/** Artwork shown by operating-system media controls. */
export interface AudioMediaSessionArtwork {
  /** Absolute or app-relative artwork URL. */
  readonly src: string
  /** Image dimensions such as `512x512`. */
  readonly sizes?: string
  /** MIME type such as `image/png`. */
  readonly type?: string
}

/** Metadata shown in browser, headset, keyboard, and lock-screen media controls. */
export interface AudioMediaSessionMetadata {
  /** Track or program title. */
  readonly title?: string
  /** Artist, host, narrator, or creator name. */
  readonly artist?: string
  /** Album, podcast, audiobook, or collection name. */
  readonly album?: string
  /** Artwork candidates shown by supported system media surfaces. */
  readonly artwork?: readonly AudioMediaSessionArtwork[]
}

/** Configures browser Media Session integration for an {@link AudioPlayer}. */
export interface AudioMediaSessionOptions {
  /**
   * Enables or disables Media Session integration.
   *
   * @defaultValue `true`
   */
  readonly enabled?: boolean
  /** Default metadata used when the active playlist track does not provide metadata. */
  readonly metadata?: AudioMediaSessionMetadata
  /**
   * Seconds moved by headset or system seek-forward and seek-backward actions.
   *
   * @defaultValue `10`
   */
  readonly seekOffset?: number
}

export interface BrowserMediaSessionContext {
  play: () => Promise<void>
  pause: () => void
  stop: () => void
  previous: () => Promise<boolean>
  next: () => Promise<boolean>
  seek: (seconds: number) => Promise<void>
  fastSeek: (seconds: number) => Promise<void>
  getMetadata: () => AudioMediaSessionMetadata | undefined
  getCurrentTime: () => number
  getDuration: () => number
  getPlaybackRate: () => number
  getErrorPublicationSequence: () => number
  wasErrorPublishedSince: (error: unknown, publicationSequence: number) => boolean
}

type BrowserMediaSessionGlobal = typeof globalThis & {
  navigator?: Navigator & { mediaSession?: MediaSession }
  MediaMetadata?: typeof MediaMetadata
}

/** Browser Media Session adapter used by AudioPlayer. */
export class BrowserMediaSession {
  // AI modified: native private names let consumers minify internal state without renaming engine or browser APIs.
  readonly #context: BrowserMediaSessionContext
  readonly #mediaSession?: MediaSession
  readonly #mediaMetadata?: typeof MediaMetadata
  readonly #seekOffset: number
  #playbackState: PlaybackState = 'idle'
  readonly #registration?: MediaSessionRegistration
  #isDisposalRequested = false

  constructor(options: AudioMediaSessionOptions, context: BrowserMediaSessionContext) {
    const browserGlobal = globalThis as BrowserMediaSessionGlobal

    this.#context = context
    this.#mediaSession = options.enabled === false ? undefined : browserGlobal.navigator?.mediaSession
    this.#mediaMetadata = browserGlobal.MediaMetadata
    this.#seekOffset = Number.isFinite(options.seekOffset) && options.seekOffset && options.seekOffset > 0
      ? options.seekOffset
      : defaultSeekOffset

    if (!this.#mediaSession) {
      return
    }

    // AI modified: audio and video share the browser controls even when bundled separately.
    this.#registration = new MediaSessionRegistration(this.#mediaSession, () => this.#restoreMediaSession())
    this.#registration.register()
  }

  refreshMetadata(): void {
    if (!this.#registration?.isOwner()) {
      return
    }

    try {
      this.#showMetadata()
    }
    catch {
      // AI modified: optional system presentation failures must not interrupt player metadata updates.
    }
  }

  setPlaybackState(state: PlaybackState): void {
    if (this.#isDisposalRequested || !this.#mediaSession) {
      return
    }

    this.#playbackState = state
    if (!this.#registration?.isOwner()) {
      return
    }

    try {
      this.#showPlaybackState()
    }
    catch {
      // AI modified: optional system presentation failures must not interrupt playback state transitions.
    }
  }

  setPositionState(): void {
    if (
      this.#isDisposalRequested
      || !this.#registration?.isOwner()
      || !this.#mediaSession?.setPositionState
    ) {
      return
    }

    const duration = this.#context.getDuration()
    if (!Number.isFinite(duration) || duration <= 0) {
      // AI modified: invalid timelines clear the previous owner's position instead of leaking stale progress.
      this.#clearPositionState()
      return
    }

    const currentTime = this.#context.getCurrentTime()
    const playbackRate = this.#context.getPlaybackRate()
    const position = Number.isFinite(currentTime)
      ? Math.min(Math.max(currentTime, 0), duration)
      : 0

    try {
      this.#mediaSession.setPositionState({
        duration,
        playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
        position,
      })
    }
    catch {
      // Unsupported or inconsistent position state should not break playback.
    }
  }

  activate(): void {
    this.#registration?.activate()
  }

  dispose(): void {
    this.#isDisposalRequested = true
    this.#registration?.dispose()
  }

  #attachActionHandlers(): void {
    this.#setActionHandler('play', this.#context.play)
    this.#setActionHandler('pause', this.#context.pause)
    this.#setActionHandler('stop', this.#context.stop)
    this.#setActionHandler('previoustrack', this.#context.previous)
    this.#setActionHandler('nexttrack', this.#context.next)
    this.#setActionHandler('seekbackward', details => this.#seekBy(-(details.seekOffset ?? this.#seekOffset)))
    this.#setActionHandler('seekforward', details => this.#seekBy(details.seekOffset ?? this.#seekOffset))
    this.#setActionHandler('seekto', details => this.#seekTo(details))
  }

  #setActionHandler(action: MediaSessionAction, handle: (details: MediaSessionActionDetails) => void | Promise<unknown>): void {
    try {
      // AI modified: install the ownership check once per handler, without allocating a closure on every press.
      this.#mediaSession?.setActionHandler(action, details => this.#dispatchOwnedMediaAction(handle, details))
    }
    catch {
      // Some browsers expose Media Session but reject individual action handlers.
    }
  }

  #dispatchOwnedMediaAction(action: (details: MediaSessionActionDetails) => void | Promise<unknown>, details: MediaSessionActionDetails): void {
    // AI modified: browser-retained handlers become inert immediately after ownership changes or disposal.
    if (this.#isDisposalRequested || !this.#registration?.isOwner()) {
      return
    }

    const errorPublicationSequence = this.#context.getErrorPublicationSequence()
    try {
      void Promise.resolve(action(details)).catch(error => this.#reportActionFailure(error, errorPublicationSequence))
    }
    catch (error) {
      // AI modified: system actions have no promise caller, so preserve failures through host error reporting.
      this.#reportActionFailure(error, errorPublicationSequence)
    }
  }

  #reportActionFailure(error: unknown, errorPublicationSequence: number): void {
    if (this.#isDisposalRequested || !this.#registration?.isOwner()) {
      // AI modified: a late action from a released owner cannot report expected cancellation into the host.
      return
    }

    if (error instanceof GAudioError && error.code === 'LOAD_ABORTED') {
      // AI modified: a newer source or lifecycle command makes the superseded system action an expected cancellation.
      return
    }

    // AI modified: player-owned load and playback failures already have an observable error-event channel.
    if (this.#context.wasErrorPublishedSince(error, errorPublicationSequence)) {
      return
    }

    reportHostError(error, 'Media Session action and error reporter failed')
  }

  #restoreMediaSession(): void {
    if (this.#isDisposalRequested || !this.#registration?.isOwner()) {
      return
    }

    // AI modified: restored owners reclaim handlers and their last known system-media presentation.
    this.#attachActionHandlers()
    const restorationErrors: unknown[] = []
    try {
      this.#showMetadata()
    }
    catch (error) {
      restorationErrors.push(error)
    }
    try {
      this.#showPlaybackState()
    }
    catch (error) {
      restorationErrors.push(error)
    }
    try {
      this.setPositionState()
    }
    catch (error) {
      restorationErrors.push(error)
    }

    if (restorationErrors.length > 0) {
      throw restorationErrors[0]
    }
  }

  #showMetadata(): void {
    const mediaSession = this.#mediaSession
    // AI modified: read the player-owned snapshot on activation, without retaining another artwork list.
    const metadata = this.#context.getMetadata()
    if (!mediaSession) {
      return
    }

    if (!metadata || !this.#mediaMetadata) {
      mediaSession.metadata = null
      return
    }

    const MediaMetadataConstructor = this.#mediaMetadata

    try {
      mediaSession.metadata = new MediaMetadataConstructor({
        title: metadata.title,
        artist: metadata.artist,
        album: metadata.album,
        artwork: metadata.artwork?.map(artwork => ({
          src: artwork.src,
          sizes: artwork.sizes,
          type: artwork.type,
        })),
      })
    }
    catch {
      mediaSession.metadata = null
    }
  }

  #showPlaybackState(): void {
    const mediaSession = this.#mediaSession
    if (!mediaSession) {
      return
    }

    if (this.#playbackState === 'playing') {
      mediaSession.playbackState = 'playing'
      return
    }

    mediaSession.playbackState = this.#playbackState === 'idle' || this.#playbackState === 'error'
      ? 'none'
      : 'paused'
  }

  #clearPositionState(): void {
    try {
      this.#mediaSession?.setPositionState?.()
    }
    catch {
      // Unsupported position clearing should not break playback or ownership cleanup.
    }
  }

  #seekBy(offset: number): Promise<void> {
    const duration = this.#context.getDuration()
    const maxTime = Number.isFinite(duration) && duration > 0 ? duration : Number.POSITIVE_INFINITY
    const nextTime = Math.min(Math.max(this.#context.getCurrentTime() + offset, 0), maxTime)

    // AI modified: AudioPlayer already syncs the position on successful exact and fast seeks.
    return this.#context.seek(nextTime)
  }

  #seekTo(details: MediaSessionActionDetails): Promise<void> | undefined {
    if (typeof details.seekTime !== 'number' || !Number.isFinite(details.seekTime)) {
      return
    }
    return details.fastSeek ? this.#context.fastSeek(details.seekTime) : this.#context.seek(details.seekTime)
  }
}
